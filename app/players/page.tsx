import { Suspense } from "react";
import PlayersView from "@/components/PlayersView";
import type { Metadata } from "next";

// Prebuilt shell. The year (?year=) is read in the browser by PlayersView, so this page
// needs no server at request time.
export const metadata: Metadata = {
  title: "NFL Draft Prospects",
  description:
    "Search and filter every NFL Draft prospect by measurables, scouting grades, and projected round.",
  openGraph: {
    title: "NFL Draft Prospects | DraftMap",
    description: "Every NFL Draft prospect with measurables, scouting grades, and projected round.",
  },
};

export default function PlayersPage() {
  return (
    <main style={{ minHeight: "100vh", background: "#F5EFE4", padding: "24px 20px" }}>
      <Suspense fallback={null}>
        <PlayersView />
      </Suspense>
    </main>
  );
}
