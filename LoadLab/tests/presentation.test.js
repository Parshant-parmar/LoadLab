import test from 'node:test';
import assert from 'node:assert/strict';
import {formatNumber, comparisonValue, reportsComparable, configurationValue, latencyDirection} from '../public/js/presentation.js';

test('comparison formatting rounds only display values and handles missing values', () => {
  assert.equal(formatNumber(29.696645479999717, 'ms'), '29.70 ms');
  assert.equal(comparisonValue(3674.3832108533325, 'ms', true), '+3,674.38 ms');
  assert.equal(comparisonValue(-1.234, '%', true), '-1.23 pp');
  assert.equal(comparisonValue(0, '%', true), '0 pp');
  for (const value of [null, undefined, NaN, Infinity, -Infinity]) assert.equal(comparisonValue(value, 'ms'), 'N/A');
  assert.equal(formatNumber(12345, 'count'), '12,345');
});
test('comparison equivalence includes target and configuration', () => {
  const a={type:'benchmark',config:{url:'https://example.test',method:'GET',count:50}};
  assert.equal(reportsComparable(a, structuredClone(a)),true);
  assert.equal(reportsComparable(a,{...a,type:'controlled'}),false);
  assert.equal(reportsComparable(a,{...a,config:{...a.config,count:100}}),false);
});
test('comparison hides settings that do not apply to a test type', () => {
  assert.equal(configurationValue({type:'benchmark',config:{users:1,rampUp:0}},'rampUp'),null);
  assert.equal(configurationValue({type:'controlled',config:{rampUp:0}},'rampUp'),0);
  assert.equal(configurationValue({type:'quick',config:{count:3}},'count'),3);
});
test('direction labels require comparable configurations and sufficient samples', () => {
  const report={type:'benchmark',config:{url:'https://example.test',method:'GET',count:100}};
  assert.equal(latencyDirection(report,report,'avg',100,90,100,100),'lower');
  assert.equal(latencyDirection(report,report,'avg',100,110,100,100),'higher');
  assert.equal(latencyDirection(report,report,'avg',100,98,100,100),null);
  assert.equal(latencyDirection(report,report,'avg',100,90,50,100),null);
  assert.equal(latencyDirection(report,report,'rps',100,110,100,100),null);
});
