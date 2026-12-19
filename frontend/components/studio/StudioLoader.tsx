"use client";

import dynamic from "next/dynamic";
import { Spinner } from "@/components/ui";

// The studio uses browser-only APIs (localStorage, WebGL, camera), so it renders on the client only.
const StudioApp = dynamic(() => import("./StudioApp"), {
  ssr: false,
  loading: () => (
    <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6"><Spinner label="Loading studio" /></div>
  ),
});

export default function StudioLoader() {
  return <StudioApp />;
}
