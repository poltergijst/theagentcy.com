import { siteProblem } from '@/lib/site/checks';

const MAX_LINKS = 10;

const count = (text: string, sign: string) => text.split(sign).length - 1;

/** Leaves out the punctuation and Markdown signs after an address. A bracket that closes one inside the address stays. */
function trimEnd(link: string): string {
  const end = /[.,;:!?*_~]$/.test(link) || (link.endsWith(')') && count(link, ')') > count(link, '('));
  return end ? trimEnd(link.slice(0, -1)) : link;
}

/**
 * The web addresses in what a client told us. Text doesn't show exactly where an address ends,
 * so each one comes with the other ways to read it, the most likely one first.
 */
export function linksIn(text: string): string[][] {
  const found = text.match(/(?<![a-z0-9])(?:https?:\/\/|www\.)[^\s<>"'`[\]|]+/gi) ?? [];
  const links = new Map(found.map((raw) => [trimEnd(raw), raw]));
  return [...links]
    .slice(0, MAX_LINKS)
    .map(([link, raw]) => [...new Set([link, raw, trimEnd(raw.replace(/[(*].*$/, ''))])]);
}

async function linkProblem(link: string) {
  const address = /^https?:/i.test(link) ? link : `https://${link}`;
  return URL.canParse(address) ? siteProblem(new URL(address)) : { text: 'is not a valid address' };
}

/** Describes each link that a visitor couldn't open. */
export async function brokenLinks(text: string): Promise<string[]> {
  const checked = await Promise.all(
    linksIn(text).map(async ([link, ...others]) => {
      const problem = await linkProblem(link);
      if (!problem) return null;
      for (const other of others) if (!(await linkProblem(other))) return null;
      return `${link} ${problem.text}`;
    })
  );
  return checked.filter((line) => line !== null);
}
