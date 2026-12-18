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
import assert from 'assert';
import { generateTotp } from '../src/totp.js';

describe('TOTP', function () {
  it('generates the RFC 6238 SHA-1 test code', function () {
    // Base32 encoding of the RFC test secret "12345678901234567890".
    assert.equal(
      generateTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000),
      '287082',
    );
  });

  it('rejects secrets that are not Base32', function () {
    assert.throws(() => generateTotp('abc0'), /valid Base32/u);
  });
});
