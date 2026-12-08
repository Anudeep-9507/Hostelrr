import assert from 'node:assert/strict';
import test from 'node:test';
import { COMMON_JOIN_TERMS, configuredJoinPolicySections } from '../src/lib/joinTerms';

test('joining form keeps common terms and appends only configured hostel policies', () => {
  assert.equal(COMMON_JOIN_TERMS.length, 17);
  assert.equal(COMMON_JOIN_TERMS[0].title, '1. Application and Admission');
  assert.equal(COMMON_JOIN_TERMS[15].title, '16. Acknowledgement and Acceptance');
  assert.equal(COMMON_JOIN_TERMS[16].title, 'Declaration');
  assert.deepEqual(configuredJoinPolicySections([]), []);
  assert.deepEqual(configuredJoinPolicySections([
    { title: 'Visitor hours', description: 'Visitors allowed until 8 PM.' },
    { title: '', description: 'Incomplete custom policy.' },
  ]), [{ title: 'Visitor hours', items: ['Visitors allowed until 8 PM.'] }]);
});
