import { siteProblem } from '@/lib/site/checks';

const MAX_LINKS = 10;

/** The web addresses in what a client told us. */
export function linksIn(text: string): string[] {
  const found = text.match(/\b(?:https?:\/\/|www\.)[^\s<>"'()]+/gi) ?? [];
  return [...new Set(found.map((link) => link.replace(/[.,;:!?]+$/, '')))].slice(0, MAX_LINKS);
}

/** Describes each link that a visitor couldn't open. */
export async function brokenLinks(text: string): Promise<string[]> {
  const checked = await Promise.all(
    linksIn(text).map(async (link) => {
      const address = /^https?:/i.test(link) ? link : `https://${link}`;
      const problem = URL.canParse(address) ? await siteProblem(new URL(address)) : { text: 'is not a valid address' };
      return problem && `${link} ${problem.text}`;
    })
  );
  return checked.filter((line) => line !== null);
}
