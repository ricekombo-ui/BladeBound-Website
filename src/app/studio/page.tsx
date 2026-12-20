import type { Metadata } from "next";
import Router from "./Router";
import "./studio.css";

export const metadata: Metadata = {
  title: "Spotlight recording studio",
  description: "Private recording room",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  openGraph: null,
  twitter: null,
};

export default function StudioPage() {
  return <Router />;
}
