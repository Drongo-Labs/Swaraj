import assert from "node:assert/strict";
import test from "node:test";
import {
  AmountConversionError,
  atomicToDecimalString,
  decimalToAtomicForCurrency,
  decimalToAtomicString,
} from "../dist/index.js";

test("decimalToAtomicString golden vectors for a 6-decimal asset", () => {
  assert.equal(decimalToAtomicString("50", 6), "50000000");
  assert.equal(decimalToAtomicString("50.00", 6), "50000000");
  assert.equal(decimalToAtomicString("49.99", 6), "49990000");
  assert.equal(decimalToAtomicString("50.01", 6), "50010000");
  assert.equal(decimalToAtomicString("0", 6), "0");
  assert.equal(decimalToAtomicString("0.000001", 6), "1");
  assert.equal(decimalToAtomicString("00050.10", 6), "50100000");
});

test("decimalToAtomicString rejects extra decimals and non-decimal input", () => {
  assert.throws(() => decimalToAtomicString("1.1234567", 6), (error) =>
    error instanceof AmountConversionError && error.code === "too_many_decimals");
  assert.throws(() => decimalToAtomicString("1e2", 6), (error) =>
    error instanceof AmountConversionError && error.code === "invalid_decimal");
  assert.throws(() => decimalToAtomicString("-1", 6), (error) =>
    error instanceof AmountConversionError && error.code === "invalid_decimal");
});

test("decimalToAtomicForCurrency uses the known-asset table", () => {
  assert.equal(decimalToAtomicForCurrency("50", "USD"), "50000000");
  assert.equal(decimalToAtomicForCurrency("50", "USDC"), "50000000");
  assert.equal(decimalToAtomicForCurrency("1.25", "EUR"), "125");
  assert.throws(() => decimalToAtomicForCurrency("1", "XYZ"), (error) =>
    error instanceof AmountConversionError && error.code === "unknown_currency");
});

test("atomicToDecimalString golden vectors", () => {
  assert.equal(atomicToDecimalString("50000000", 6), "50");
  assert.equal(atomicToDecimalString("7500000", 6), "7.5");
  assert.equal(atomicToDecimalString("125", 2), "1.25");
  assert.equal(atomicToDecimalString("1", 6), "0.000001");
  assert.equal(atomicToDecimalString("0", 6), "0");
  assert.equal(atomicToDecimalString("00050100000", 6), "50.1");
});

test("atomicToDecimalString trims trailing fraction zeros and guards decimals", () => {
  assert.equal(atomicToDecimalString("500000000", 8), "5");
  assert.equal(atomicToDecimalString("123", 0), "123");
  assert.equal(atomicToDecimalString("abc", 6), "abc");
  assert.throws(() => atomicToDecimalString("1", 25), (error) =>
    error instanceof AmountConversionError && error.code === "invalid_decimal");
});
