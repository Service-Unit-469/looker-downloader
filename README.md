[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0) [![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=Service-Unit-469_looker-download&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=Service-Unit-469_looker-download) ![npm (scoped)](https://img.shields.io/npm/v/%40service-unit-469/looker-downloader) [![CI Build](https://github.com/Service-Unit-469/looker-download/actions/workflows/build.yml/badge.svg)](https://github.com/Service-Unit-469/looker-download/actions/workflows/build.yml)

# Looker Downloader

A library for downloading reports from Looker using puppeteer.

## Use

### As a Library

First install the library:

    npm i  @service-unit-469/looker-downloader

Then you can import and use the library:

    import { LookerDownload } from '@service-unit-469/looker-downloader';

    const downloader = new LookerDownload('https://test.looker.com', 'username','password');
    await downloader.login();
    await downloader.downloadReport(123,{},'./report.csv');
    downloader.shutdown();

[API Documentation](./docs/API.md)

### Via CLI

This is also available as a CLI:

    npx @service-unit-469/looker-downloader <download|download-reports> [options]

When Looker requests its authenticator code, the CLI detects the `totp` field
and prompts for the current code.

Looker also offers a trusted-computer option for a limited period. To retain
that trusted-browser state between runs, set `LOOKER_USER_DATA_DIR` to a private,
persistent directory.

To provide the current code directly instead of being prompted, use
`--totp-code` (also accepted as `--topt-code`) or set `LOOKER_TOTP_CODE`. The
code is used only when Looker presents an authenticator prompt and may expire
before login completes.

Get more details on the commands and options with:

    npx @service-unit-469/looker-downloader -h
