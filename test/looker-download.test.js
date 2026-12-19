/*
 * Copyright 2023 Service Unit 469. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import puppeteer from 'puppeteer';
import { LookerDownload } from '../src/looker-download.js';

const host = 'https://looker.example.test';
const csv = '\uFEFFName,Year\nAndré,2026\n';

describe('Looker Download Tests', function () {
  const launch = puppeteer.launch;
  let archive;
  let destinationDir;
  let downloader;
  let page;
  let launchOptions;

  beforeEach(async function () {
    destinationDir = await mkdtemp(join(tmpdir(), 'looker-download-test-'));
    archive = new AdmZip();

    let downloadPath;
    page = {
      url: () => `${host}/dashboards`,
      _client: () => ({
        send: async (method, options) => {
          assert.equal(method, 'Page.setDownloadBehavior');
          downloadPath = options.downloadPath;
        },
      }),
      goto: async (url) => {
        if (new URL(url).pathname.endsWith('/downloadzip')) {
          archive.writeZip(join(downloadPath, 'report.zip'));
          throw new Error('net::ERR_ABORTED');
        }
      },
    };
    puppeteer.launch = async (options) => {
      launchOptions = options;
      return {
        newPage: async () => page,
        close: async () => {},
      };
    };
    downloader = new LookerDownload({ host });
  });

  afterEach(async function () {
    puppeteer.launch = launch;
    try {
      await downloader?.close();
    } finally {
      if (destinationDir) {
        await rm(destinationDir, { recursive: true, force: true });
      }
    }
  });

  it('downloads the first CSV from a report', async function () {
    await downloader.login();
    archive.addFile('README.txt', Buffer.from('Report notes'));
    archive.addFile('first.csv', Buffer.from(csv));
    archive.addFile('second.csv', Buffer.from('Name,Year\nJo,2025\n'));
    const destination = join(destinationDir, 'report.csv');

    await downloader.downloadReport(123, { Year: 'Current Year' }, destination);

    assert.equal(await readFile(destination, 'utf8'), csv);
  });

  it('downloads all CSVs, including nested files', async function () {
    await downloader.login();
    archive.addFile('README.txt', Buffer.from('Report notes'));
    archive.addFile('first.csv', Buffer.from(csv));
    archive.addFile('nested/second.csv', Buffer.alloc(0));
    const first = join(destinationDir, 'first.csv');
    const second = join(destinationDir, 'nested', 'second.csv');

    const files = await downloader.downloadReportFiles(123, {}, destinationDir);

    assert.deepEqual(files, [first, second]);
    assert.equal(await readFile(first, 'utf8'), csv);
    assert.equal(await readFile(second, 'utf8'), '');
  });

  it('rejects a report with no CSVs without writing a file', async function () {
    await downloader.login();
    archive.addFile('README.txt', Buffer.from('Report notes'));
    const destination = join(destinationDir, 'report.csv');

    await assert.rejects(downloader.downloadReport(123, {}, destination), {
      message: 'No CSV files found in the report',
    });
    await assert.rejects(
      downloader.downloadReportFiles(123, {}, destinationDir),
      { message: 'No CSV files found in the report' },
    );
    await assert.rejects(readFile(destination), { code: 'ENOENT' });
  });

  describe('email login', function () {
    const username = 'test@example.test';
    const password = 'test-password';
    let inputs;
    let challenge;
    let submittedCode;
    let remembered;

    beforeEach(function () {
      inputs = new Map();
      submittedCode = undefined;
      remembered = false;
      challenge = {
        type: async (value) => inputs.set('totp', value),
        press: async (key) => {
          assert.equal(key, 'Enter');
          submittedCode = inputs.get('totp');
        },
      };
      Object.assign(page, {
        url: () => `${host}/login`,
        waitForSelector: async (selector) => {
          if (selector !== 'input[name="totp"]') {
            return { evaluate: async () => 'a' };
          }
          if (!challenge || submittedCode) {
            throw new Error('One-time-code field is absent');
          }
          return challenge;
        },
        waitForNavigation: async () => {},
        click: async () => {},
        type: async (selector, value) => inputs.set(selector, value),
        $: async (selector) => {
          if (selector === 'input[type="checkbox"][name="remember"]') {
            return {
              evaluate: async () => remembered,
              click: async () => {
                remembered = true;
              },
            };
          }
          return null;
        },
      });
    });

    it('logs in when no one-time code is required', async function () {
      challenge = null;
      downloader = new LookerDownload({ host, username, password });

      await downloader.login();

      assert.equal(inputs.get('input[name=email]'), username);
      assert.equal(inputs.get('input[name=password]'), password);
      assert.equal(submittedCode, undefined);
    });

    it('submits a supplied code and remembers the browser', async function () {
      downloader = new LookerDownload({
        host,
        username,
        password,
        userDataDir: destinationDir,
        rememberDevice: true,
        totpCode: ' 123456 ',
      });

      await downloader.login();

      assert.equal(launchOptions.userDataDir, destinationDir);
      assert.equal(submittedCode, '123456');
      assert.equal(remembered, true);
    });

    it('rejects a nonnumeric code from the provider', async function () {
      downloader = new LookerDownload({
        host,
        username,
        password,
        authorizationCodeProvider: async (account) => {
          assert.deepEqual(account, { host, username });
          return 'abc';
        },
      });

      await assert.rejects(downloader.login(), {
        message: 'The Looker authorization code must contain only digits.',
      });
      assert.equal(submittedCode, undefined);
    });

    it('rejects a code if the challenge remains visible', async function () {
      challenge.press = async () => {};
      downloader = new LookerDownload({
        host,
        username,
        password,
        totpCode: '123456',
      });

      await assert.rejects(downloader.login(), {
        message:
          'One-time-code authorization did not complete. Check the code and Looker challenge field.',
      });
      assert.equal(inputs.get('totp'), '123456');
    });
  });
});
