'use strict';

const crypto = require('crypto');

const KEY_LEN = 64;

function hashPassword(plain) {
  const password = String(plain || '');
  if (!password) throw new Error('密码不能为空');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, KEY_LEN).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(plain, stored) {
  const password = String(plain || '');
  const record = String(stored || '');
  if (!password || !record) return false;
  const parts = record.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hash] = parts;
  let expected;
  try {
    expected = Buffer.from(hash, 'hex');
  } catch (err) {
    return false;
  }
  if (expected.length !== KEY_LEN) return false;
  const actual = crypto.scryptSync(password, salt, KEY_LEN);
  return crypto.timingSafeEqual(actual, expected);
}

/** 中国大陆手机号：11 位、1 开头、第二位 3-9 */
function isPhone(value) {
  return /^1[3-9]\d{9}$/.test(String(value || '').trim());
}

module.exports = { hashPassword, verifyPassword, isPhone };
