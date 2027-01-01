import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import DraftChart from "@/components/DraftChart";
import { VALID_DRAFT_YEARS } from "@/lib/sheets";

interface Props {
  params: { year: string };
}

// Only the listed years exist; anything else is a static 404.
export const dynamicParams = false;

export async function generateStaticParams() {
  return VALID_DRAFT_YEARS.map((year) => ({ year: String(year) }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const year = parseInt(params.year, 10);
  const validYears: readonly number[] = VALID_DRAFT_YEARS;
  if (!validYears.includes(year)) return {};

  return {
    title: `${year} NFL Draft Map`,
    description: `${year} NFL Draft chart: every prospect visualized by position, round, and tier, with positional depth and talent cliffs in view.`,
    openGraph: {
      title: `${year} NFL Draft Map | DraftMap`,
      description: `Visual ${year} NFL Draft analysis. Every prospect charted by position and tier.`,
    },
    alternates: {
      canonical: `https://draftmap.app/draft/${year}`,
    },
  };
}

export default function DraftYearPage({ params }: Props) {
  const year = parseInt(params.year, 10);
  const validYears: readonly number[] = VALID_DRAFT_YEARS;

  if (!validYears.includes(year)) {
    notFound();
  }

  return (
    <main className="min-h-screen bg-dm-bg">
      <Suspense fallback={null}>
        <DraftChart year={year} />
      </Suspense>
    </main>
  );
}
