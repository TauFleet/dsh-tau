import assert from 'node:assert/strict';
import {test} from 'node:test';
import {noticeFor} from './reset.ts';

test('the notice of a box set up again is its harness’s, and says which files, mounted there, are as the agent left them', () => {
  const site = {mode: 'replace', base: 'site', place: '/work/site'} as const;
  const cache = {mode: 'in', base: 'cache', place: '/in/cache'} as const;
  assert.equal(noticeFor('Your box is new.', {site}), 'Your box is new.');
  assert.equal(
    noticeFor('Your box is new.', {
      site: {...site, ref: 'vol:site'},
      cache: {...cache, ref: 'vol:cache'},
    }),
    'Your box is new. But what you left in /work/site is still there: it is mounted.',
  );
});
