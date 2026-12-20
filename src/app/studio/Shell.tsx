"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AudioLines, Moon, Sun } from "lucide-react";
import css from "./Spaces.module.css";

// Page frame for the studio's home, studio and project screens: brand, theme toggle.
export default function Shell({ children, back }: { children: ReactNode; back?: { href: string; label: string } }) {
  const [dark, theme] = useState(false);
  useEffect(() => {
    // Read the saved theme after mount so server and client markup match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    theme(localStorage.getItem("tw-dark") === "1");
  }, []);
  function toggle() {
    localStorage.setItem("tw-dark", dark ? "0" : "1");
    theme(!dark);
  }
  return (
    <div className={"tw " + css.page} data-dark={dark}>
      <header>
        <div className="brand">
          <AudioLines />
          Spotlight
        </div>
        <span className="subtitle">Recording studio</span>
        <div className="row end">
          {back && (
            <a className={css.back} href={back.href}>
              ← {back.label}
            </a>
          )}
          <button aria-label={dark ? "Light mode" : "Dark mode"} onClick={toggle}>
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>
      <main className={css.main}>{children}</main>
    </div>
  );
}
