#!/usr/bin/env node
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

import { readFile } from 'node:fs/promises';
import { Command } from 'commander';
import { LookerDownload } from './looker-download.js';

const normalizeOptions = (options) => ({
  ...options,
  totpCode:
    options.totpCode ?? options.toptCode ?? process.env.LOOKER_TOTP_CODE,
});

const addCommonOptions = (cmd) =>
  cmd
    .requiredOption('--host <host>', 'the looker host', process.env.LOOKER_HOST)
    .requiredOption(
      '--username <username>',
      'the looker username',
      process.env.LOOKER_USERNAME,
    )
    .requiredOption(
      '--password <password>',
      'the looker password',
      process.env.LOOKER_PASSWORD,
    )
    .option(
      '--totp-code <code>',
      'one-time authenticator code (or set LOOKER_TOTP_CODE)',
    )
    .option('--topt-code <code>', 'alias for --totp-code')
    .option(
      '--user-data-dir <path>',
      'persistent Puppeteer profile directory (prefer LOOKER_USER_DATA_DIR)',
      process.env.LOOKER_USER_DATA_DIR,
    )
    .option('--debug', 'enable headful mode');

const program = new Command();

program
  .name('looker-download')
  .description('CLI for downloading reports from Looker');

addCommonOptions(
  program.command('download').description('Download a report from Looker'),
)
  .requiredOption('--report <report>', 'the report to download')
  .requiredOption(
    '--filter <filter>',
    'the filter to filter the report contents',
    '{}',
  )
  .requiredOption(
    '--destination <destination>',
    'the destination file to download te report',
  )
  .action(async (options) => {
    const downloader = new LookerDownload(normalizeOptions(options));
    await downloader.login();
    await downloader.downloadReport(
      options.report,
      options.filter,
      options.destination,
    );
    console.log(
      `Report ${options.report} downloaded successfully to ${options.destination}`,
    );
    await downloader.close();
  });

addCommonOptions(
  program
    .command('download-csvs')
    .description('Download a report with multiple CSV files from Looker'),
)
  .requiredOption('--report <report>', 'the report to download')
  .requiredOption(
    '--filter <filter>',
    'the filter to filter the report contents',
    '{}',
  )
  .requiredOption('--folder <folder>', 'the folder to download the report')
  .action(async (options) => {
    const downloader = new LookerDownload(normalizeOptions(options));
    await downloader.login();
    await downloader.downloadReportFiles(
      options.report,
      options.filter,
      options.folder,
    );
    console.log(
      `Report ${options.report} downloaded successfully to ${options.folder}`,
    );
    await downloader.close();
  });

addCommonOptions(
  program
    .command('download-reports')
    .description('Download multiple reports from Looker')
    .requiredOption(
      '--input <input>',
      'a JSON file containing the reports to download',
    ),
).action(async (options) => {
  const downloader = new LookerDownload(normalizeOptions(options));
  await downloader.login();

  const reports = JSON.parse(await readFile(options.input));
  for await (const report of reports) {
    if (report.multiple) {
      await downloader.downloadReportFiles(
        report.report,
        report.filter,
        report.destination,
      );
    } else {
      await downloader.downloadReport(
        report.report,
        report.filter,
        report.destination,
      );
    }
  }
  console.log('Reports downloaded successfully!');
  await downloader.close();
});

program.parse();
