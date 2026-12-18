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
import AdmZip from 'adm-zip';
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { sync as glob } from 'glob';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import puppeteer from 'puppeteer';
import pRetry from 'p-retry';
import { generateTotp } from './totp.js';

/**
 * @typedef LookerDownloadConfig The configuration for the looker download function
 * @property {string} host the host to connect to
 * @property {string} username the username to connect with
 * @property {string} password the password to connect with
 * @property {string} [totpSecret] Base32-encoded authenticator secret for TOTP
 * @property {string} [totpCode] one-time authenticator code for this login
 * @property {boolean} [headless] if puppeteer should run in headless or headful mode
 * @property {any} [log] a logger to use, by default will use console
 */

/**
 * A client for downloading reports for looker
 */
class LookerDownload {
  /**
   * @type {import('puppeteer').Browser | undefined}
   */
  #browser;

  #config;

  #log;

  /**
   * @type {import('puppeteer').Page | undefined}
   */
  #page;

  /**
   * Construct a new LookerDownload instance
   * @param {LookerDownloadConfig} config the configuration for this instance
   * @class
   */
  constructor(config) {
    this.#log = config.log || console;
    this.#config = config;
  }

  /**
   * @param {string} report
   * @param {string} tmpDir
   * @param {Record<string,string>} filter}
   */
  async #doDownload(report, tmpDir, filter = {}) {
    const url = `${
      this.#config.host
    }/dashboards/${report}/downloadzip?filters=${encodeURIComponent(
      JSON.stringify(filter),
    )}`;

    await this.#page._client().send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: tmpDir,
    });

    this.#log.info(`Downloading report ${report}...`);
    try {
      await this.#page.goto(url);
    } catch (e) {
      this.#log.debug(`Expected network abort ${e}`);
    }

    const fileName = await pRetry(
      () => {
        this.#log.info(`Checking for downloaded file in ${tmpDir}...`);
        const name = glob(`${tmpDir}/*.zip`)[0];
        if (!name) {
          throw new Error(
            'Failed to download file, usually due to a bad report configuration or authentication. Try again with headless off.',
          );
        }
        return name;
      },
      {
        onFailedAttempt: ({ attemptNumber, retriesLeft }) => {
          this.#log.info(
            `[${attemptNumber}/10] Downloaded file not found yet, ${retriesLeft} retries left...`,
          );
        },
        retries: 9,
        factor: 1.5,
        minTimeout: 2000,
      },
    );
    this.#log.info('Unpacking ZIP archive...');
    return new AdmZip(fileName);
  }

  /**
   * @deprecated
   */
  async startup() {
    await this.login();
  }

  /**
   * Authenticates with Looker, must be called before downloading any reports.
   * @returns {Promise<void>}
   */
  async login() {
    this.#log.info('Starting virtual browser...');

    const { debug, host, password, totpCode, totpSecret, username } =
      this.#config;

    let headless = true;
    if (debug) {
      headless = false;
    }

    this.#browser = await puppeteer.launch({
      headless,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    this.#page = await this.#browser.newPage();

    this.#log.info('Logging in to Looker...');
    await this.#page.goto(`${host}/login`, {
      waitUntil: 'networkidle0',
    });

    const emailLogin = await this.#page.waitForSelector(
      'input[name=email],a[href="/login/email"]',
    );
    const type = await emailLogin.evaluate((el) => el.tagName.toLowerCase());

    if (type === 'a') {
      this.#log.info('Using email login');
      await Promise.all([
        this.#page.waitForNavigation(),
        await this.#page.click('a[href="/login/email"]', {
          waitUntil: 'networkidle0',
        }),
      ]);
      await this.#page.waitForSelector('input[name=email]');
    }

    await this.#page.type('input[name=email]', username);
    await this.#page.type('input[name=password]', password);
    await Promise.all([
      this.#page.waitForNavigation(),
      this.#page.click('input[type=submit]'),
    ]);

    const totpSelector =
      'input[autocomplete="one-time-code"], input[name="totp"], input[name="totpPin"], input[name="otp"], input[name="verification_code"], input[name="verificationCode"]';
    let totpInput;
    try {
      totpInput = await this.#page.waitForSelector(totpSelector, {
        timeout: 2000,
      });
    } catch {
      // MFA is optional; a normal password login may not present a second-factor prompt.
    }

    if (totpInput) {
      if (!totpCode && !totpSecret) {
        throw new Error(
          'Looker requested an authenticator code, but none was configured. Set LOOKER_TOTP_CODE or LOOKER_TOTP_SECRET, or pass --totp-code or --totp-secret.',
        );
      }

      const code = totpCode || generateTotp(totpSecret);
      await totpInput.type(code);
      await Promise.all([
        this.#page.waitForNavigation().catch(() => {}),
        totpInput.press('Enter'),
      ]);
    }
  }

  /**
   * Downloads the file generated by the report. Includes extracting and saving the
   * zip'd CSV to the destination file
   *
   * @param {number} report the report ID
   * @param {Record<string,string>} [filter] the filter for the report
   * @param {string} [destination] the destination file to which to save the report
   * @returns {Promise<void>}
   */
  async downloadReport(report, filter = {}, destination = 'report.csv') {
    let tmpDir = null;
    try {
      tmpDir = await mkdtemp(join(tmpdir(), 'looker-download'));
      const zip = await this.#doDownload(report, tmpDir, filter);
      const csvs = zip
        .getEntries()
        .filter((entry) => entry.entryName.endsWith('.csv'));
      if (csvs.length === 0) {
        throw new Error('No CSV files found in the report');
      }
      const csv = zip.readAsText(csvs[0].entryName);
      await writeFile(destination, csv);
      this.#log.info(`Successfully written to: ${destination}`);
    } finally {
      if (tmpDir) {
        await rm(tmpDir, { recursive: true });
      }
    }
  }

  /**
   * Downloads the files generated by the report. Includes extracting and saving the
   * zip'd CSVs to the destination folder
   *
   * @param {number} report the report ID
   * @param {Record<string,string>} [filter] the filter for the report
   * @param {string} [folder] the destination folder to which to save the report
   * @returns {Promise<string[]>}
   */
  async downloadReportFiles(report, filter = {}, folder = 'report/') {
    let tmpDir = null;
    try {
      tmpDir = await mkdtemp(join(tmpdir(), 'looker-download'));
      const zip = await this.#doDownload(report, tmpDir, filter);
      const csvs = zip
        .getEntries()
        .filter((entry) => entry.entryName.endsWith('.csv'));
      if (csvs.length === 0) {
        throw new Error('No CSV files found in the report');
      }

      await mkdir(folder, { recursive: true });
      const files = await Promise.all(
        csvs.map(async (entry) => {
          const csv = zip.readAsText(entry.entryName);
          const parent = dirname(join(folder, entry.entryName));
          await mkdir(parent, { recursive: true });
          const fileName = join(folder, entry.entryName);
          this.#log.info(`Writing ${entry.entryName} to ${fileName}`);
          return writeFile(fileName, csv).then(() => fileName);
        }),
      );
      this.#log.info(
        `Successfully wrote ${files.length} files to: ${resolve(folder)}`,
      );
      return files;
    } finally {
      if (tmpDir) {
        await rm(tmpDir, { recursive: true });
      }
    }
  }

  /**
   * Shutdowns the LookerDownloader, must be called when all downloads are complete.
   * @returns {Promise<void>}
   */
  async close() {
    if (this.#browser) {
      await this.#browser.close();
    }
  }

  /**
   * @deprecated
   */
  async shutdown() {
    await this.close();
  }
}

export { LookerDownload };
