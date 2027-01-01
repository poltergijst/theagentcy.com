import Link from "next/link";
import { money } from "@/components/format";
import { Order } from "@/components/storefront/order";
import { BRAND, CURRENCY, PROMISES, REFUND_NOTE, SERVICES } from "@/lib/offer";

const H2 = "text-[1.625rem] md:text-[2.125rem] leading-[1.1] font-bold tracking-[-0.02em] [font-stretch:112%]";
const H3 = "text-[1.1875rem] font-bold";
const GAP = "pt-14 md:pt-22";

const STAGES = [
  ["Agree", "The sales agent asks questions and fills in the job sheet. You accept it and pay half."],
  ["Make", "AI agents plan the page, write the text and build it. You follow the steps on your own job page."],
  ["Check", "We check the links, the speed on a phone and the accessibility before you see the page."],
  ["Accept", "You open the preview. Ask for changes, twice at most, or accept it. Then you pay the rest and get the files."],
];

const NOTES = [
  [
    "AI does the work.",
    `The sales agent and the makers are software.${
      PROMISES.contactEmail ? ` For anything they can't solve, write to ${PROMISES.contactEmail}.` : ""
    }`,
  ],
  [
    "AI makes mistakes.",
    "Our checks catch some of them. Read the facts, prices and claims on your page yourself before you accept it.",
  ],
  ...(PROMISES.buyerCondition ? [["For businesses.", PROMISES.buyerNote]] : []),
  ["We're new.", "We have no client stories to show you yet, so judge us on the job sheet and the work."],
];

export default function Storefront() {
  return (
    <div className="min-h-screen bg-paper font-sheet text-base leading-normal text-ink">
      <header className="mx-auto flex max-w-[1184px] flex-wrap items-center justify-between gap-x-6 px-4 py-3 md:px-8">
        <a href="#top" className="inline-block text-2xl leading-11 font-bold tracking-[-0.02em] [font-stretch:112%]">
          {BRAND}
        </a>
        <nav aria-label="Main" className="flex flex-wrap gap-x-6 font-medium">
          <a href="#prices" className="leading-11">
            Price
          </a>
          <a href="#how" className="leading-11">
            How it works
          </a>
          <Link href="/open" className="leading-11">
            Open my job
          </Link>
        </nav>
      </header>

      <main id="top" className="mx-auto max-w-[1184px] px-4 md:px-8">
        <div className="max-w-[900px] pt-5 pb-6 md:py-9">
          <h1 className="text-[2.125rem] leading-[1.02] font-bold tracking-[-0.03em] text-balance [font-stretch:112%] md:text-[4.25rem]">
            Describe your page.
            <br />
            AI agents build it.
          </h1>
          <p className="mt-4.5 max-w-[640px] text-[1.1875rem]">
            A complete landing page for your business for {money(SERVICES.landing_page.priceCents, CURRENCY)} without VAT.
            Agree what goes on it in this chat, then follow the work and see a preview before you pay the second half.
          </p>
        </div>

        <Order />

        <section id="prices" className={GAP}>
          <div className="flex flex-wrap gap-x-10 gap-y-6 border-t-2 border-b-[1.5px] border-ink pt-6 pb-7">
            <div className="flex-[1_1_280px]">
              <h2 className={H2}>Landing page</h2>
              <div className="mt-3.5 text-[3.5rem] leading-none font-bold [font-stretch:82%]">
                {money(SERVICES.landing_page.priceCents, CURRENCY)}
              </div>
              <p className="mt-2">
                Without VAT. You pay half when you accept the job sheet, and half when you accept the finished page.
              </p>
              <p className="mt-2">
                We aim for a first preview {PROMISES.previewHours} hours after your deposit. {REFUND_NOTE}
              </p>
            </div>
            <div className="flex-[1_1_280px]">
              <h3 className={`mb-2 ${H3}`}>You get</h3>
              <ul className="list-disc space-y-1.5 pl-5">
                {PROMISES.included.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div className="flex-[1_1_280px]">
              <h3 className={`mb-2 ${H3}`}>You don&apos;t get</h3>
              <ul className="list-disc space-y-1.5 pl-5">
                {PROMISES.excluded.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="how" className={GAP}>
          <h2 className={`mb-6 ${H2}`}>From chat to finished page</h2>
          <ol className="flex flex-wrap gap-x-8 gap-y-7">
            {STAGES.map(([name, text], i) => (
              <li key={name} className="flex-[1_1_230px]">
                <h3 className={`mb-1 ${H3}`}>
                  {i + 1}. {name}
                </h3>
                {text}
              </li>
            ))}
          </ol>
        </section>

        <section className={`flex flex-wrap gap-x-8 gap-y-5 pb-14 md:pb-22 ${GAP}`}>
          <h2 className={`flex-[1_1_300px] ${H2}`}>Before you order</h2>
          <div className="flex max-w-[680px] flex-[2_1_420px] flex-col gap-4">
            {NOTES.map(([lead, text]) => (
              <p key={lead}>
                <strong>{lead}</strong> {text}
              </p>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
