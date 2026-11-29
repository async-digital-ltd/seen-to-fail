import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { fileAt } from './generated.ts';

/**
 * The canfail-action release this repository runs on, held level wherever it
 * is written down a second time (#249).
 *
 * The release is pinned once, by commit, in the replay workflow. It is
 * restated wherever a reader is shown how to use the action, and nothing made
 * a restated pin move with the workflow's: a restated pin is prose, and prose
 * goes on reading well after the thing it describes has moved.
 *
 * For the plugin the pin is more than an example. Its skill installs canfail
 * from the requirements file at that commit, and the workflow its `ci` file
 * writes runs the action at that commit, so a plant scored on a developer's
 * machine and the same plant scored in CI are graded by the same versions
 * only while the two commits are one.
 */
const workflowFile = '.github/workflows/replay.yml';

/**
 * The plugin's files that restate the pin, from the repository root.
 *
 * The root README restates it as well, in its example of the action, and is
 * not held here yet. Its example names an earlier release, and levelling it
 * means changing the exception that the test of documented paths, in
 * `readme.test.ts`, keeps for that exact line.
 */
const restatedIn = [
  'plugin/skills/seen-to-fail/SKILL.md',
  'plugin/skills/seen-to-fail/ci.md',
] as const;

/** One place a file names the release, as it is written there. */
interface Mention {
  /**
   * How it is written: after the `@` of a `uses:` line, or inside the address
   * of a file at that commit.
   */
  readonly form: 'uses' | 'address';
  /** What is written where the commit belongs, which may not be a commit. */
  readonly commit: string;
  /** The release tag in the comment beside a `uses:` line, when it has one. */
  readonly tag: string | null;
}

const usesLine = /canfail-action@([\w.-]+)(?:[ \t]+#[ \t]+(v[\w.-]+))?/gu;
const fileAddress = /canfail-action\/([0-9a-f]{40})\//gu;

/** Every mention of the release in a text, in both of the forms it takes. */
function mentionsIn(text: string): Mention[] {
  return [
    ...[...text.matchAll(usesLine)].map((match): Mention => ({
      form: 'uses',
      commit: match[1] ?? '',
      tag: match[2] ?? null,
    })),
    ...[...text.matchAll(fileAddress)].map((match): Mention => ({
      form: 'address',
      commit: match[1] ?? '',
      tag: null,
    })),
  ];
}

/**
 * Every way the restated pins differ from the workflow's, each naming its
 * file, or nothing when they are level.
 *
 * A file that names no pin at all is a difference too. It would otherwise
 * pass by having nothing to compare, which is how a list like `restatedIn`
 * goes on looking checked after the sentence it was written for is gone.
 */
function differences(
  workflow: readonly Mention[],
  restated: ReadonlyMap<string, readonly Mention[]>,
): string[] {
  const [pin, ...others] = workflow;
  if (
    pin === undefined ||
    others.length > 0 ||
    !/^[0-9a-f]{40}$/u.test(pin.commit) ||
    pin.tag === null
  ) {
    return [
      `The replay workflow names the action ${String(workflow.length)} times, and exactly one pin by full commit with its tag was expected.`,
    ];
  }

  const problems: string[] = [];
  for (const [file, mentions] of restated) {
    if (mentions.length === 0) {
      problems.push(`${file} names no pin, so nothing in it was compared.`);
    }
    for (const mention of mentions) {
      if (mention.commit !== pin.commit) {
        problems.push(
          `${file} names ${mention.commit}, and the replay workflow pins ${pin.commit}.`,
        );
      } else if (mention.form === 'uses' && mention.tag !== pin.tag) {
        problems.push(
          `${file} calls that commit ${mention.tag ?? 'nothing'}, and the replay workflow calls it ${pin.tag}.`,
        );
      }
    }
  }
  return problems;
}

it('names each file whose restated pin differs from the one the replay workflow runs', () => {
  const current = 'a'.repeat(40);
  const earlier = 'b'.repeat(40);
  const workflow = mentionsIn(
    `uses: async-digital-ltd/canfail-action@${current} # v1.0.1`,
  );

  expect(
    differences(
      workflow,
      new Map([
        [
          'level.md',
          mentionsIn(`- uses: x/canfail-action@${current} # v1.0.1`),
        ],
        [
          'address.md',
          mentionsIn(`canfail-action/${current}/requirements.txt`),
        ],
      ]),
    ),
  ).toStrictEqual([]);

  expect(
    differences(
      workflow,
      new Map([
        ['behind.md', mentionsIn(`canfail-action@${earlier} # v1.0.0`)],
        ['retagged.md', mentionsIn(`canfail-action@${current} # v1.0.0`)],
        ['untagged.md', mentionsIn(`canfail-action@${current}`)],
        ['by-tag.md', mentionsIn('canfail-action@v1 # v1.0.1')],
        [
          'address.md',
          mentionsIn(`canfail-action/${earlier}/requirements.txt`),
        ],
        ['silent.md', mentionsIn('The action, with no pin beside it.')],
      ]),
    ),
  ).toStrictEqual([
    `behind.md names ${earlier}, and the replay workflow pins ${current}.`,
    `retagged.md calls that commit v1.0.0, and the replay workflow calls it v1.0.1.`,
    `untagged.md calls that commit nothing, and the replay workflow calls it v1.0.1.`,
    `by-tag.md names v1, and the replay workflow pins ${current}.`,
    `address.md names ${earlier}, and the replay workflow pins ${current}.`,
    'silent.md names no pin, so nothing in it was compared.',
  ]);
});

it('refuses to compare against a workflow that does not pin the action once, by commit, with its tag', () => {
  const restated = new Map([['level.md', mentionsIn('canfail-action@v1')]]);
  const refusal = (count: number): string[] => [
    `The replay workflow names the action ${String(count)} times, and exactly one pin by full commit with its tag was expected.`,
  ];
  const pin = `canfail-action@${'a'.repeat(40)} # v1.0.1`;

  expect(differences(mentionsIn('no pin'), restated)).toStrictEqual(refusal(0));
  expect(differences(mentionsIn(`${pin}\n${pin}`), restated)).toStrictEqual(
    refusal(2),
  );
  expect(
    differences(mentionsIn('canfail-action@v1 # v1.0.1'), restated),
  ).toStrictEqual(refusal(1));
  expect(
    differences(mentionsIn(`canfail-action@${'a'.repeat(40)}`), restated),
  ).toStrictEqual(refusal(1));
});

it('holds every restated canfail-action pin to the one the replay workflow runs', () => {
  const read = (path: string): Mention[] =>
    mentionsIn(readFileSync(fileAt(path), 'utf8'));

  expect(
    differences(
      read(workflowFile),
      new Map(restatedIn.map((path) => [path, read(path)])),
    ),
  ).toStrictEqual([]);
});
