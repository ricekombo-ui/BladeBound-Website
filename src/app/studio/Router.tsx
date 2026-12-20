"use client";

import { useEffect, useState } from "react";
import { CatalogError, whoAmI, type Project, type Space } from "@/lib/studio/catalog";
import Studio from "./Studio";
import Shell from "./Shell";
import Home, { LocalFilesButton } from "./Home";
import SpaceView from "./SpaceView";
import ProjectView from "./ProjectView";
import css from "./Spaces.module.css";

type View =
  | { kind: "loading" }
  | { kind: "guest" }
  | { kind: "signed-out" }
  | { kind: "no-access"; text: string }
  | { kind: "home" }
  | { kind: "space"; id: string }
  | { kind: "project"; id: string };

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export default function Router() {
  const [view, setView] = useState<View>({ kind: "loading" });
  // Leaving the room reloads the page, which lands back on the same project.
  const [recording, record] = useState<{ project: Project; space: Space } | null>(null);

  useEffect(() => {
    // The invite lives in the URL hash, which only exists in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (new URLSearchParams(location.hash.slice(1)).get("invite")) return setView({ kind: "guest" });
    const params = new URLSearchParams(location.search);
    const project = params.get("project");
    const space = params.get("space");
    whoAmI()
      .then((me) => {
        if (!me) return setView({ kind: "signed-out" });
        if (project && uuid.test(project)) return setView({ kind: "project", id: project });
        if (space && uuid.test(space)) return setView({ kind: "space", id: space });
        if (project || space)
          return setView({ kind: "no-access", text: "This studio or project doesn't exist, or it's private." });
        setView({ kind: "home" });
      })
      .catch((e) =>
        setView({
          kind: "no-access",
          text:
            e instanceof CatalogError && e.code === "denied"
              ? "This account doesn't have studio access."
              : e instanceof Error
                ? e.message
                : "Couldn't open the studio.",
        }),
      );
  }, []);

  if (view.kind === "guest") return <Studio />;
  if (recording) return <Studio project={recording.project} space={recording.space} />;
  if (view.kind === "loading") return <Shell>{null}</Shell>;
  if (view.kind === "signed-out")
    return (
      <Shell>
        <section className={css.card}>
          <h1>Sign in to use Spotlight</h1>
          <p className={css.muted}>Spotlight is BladeBound&apos;s private recording studio for the AMC team.</p>
          <div className={css.row}>
            <a className={css.primary} href="/amc/login?next=/studio">
              Sign in
            </a>
          </div>
          <p className={css.muted}>Guests: open the full invite link your host sent.</p>
          <LocalFilesButton />
        </section>
      </Shell>
    );
  if (view.kind === "no-access")
    return (
      <Shell back={{ href: "/studio", label: "All studios" }}>
        <section className={css.card}>
          <p className={css.alert} role="alert">
            {view.text}
          </p>
        </section>
      </Shell>
    );
  if (view.kind === "space")
    return (
      <Shell back={{ href: "/studio", label: "All studios" }}>
        <SpaceView id={view.id} />
      </Shell>
    );
  if (view.kind === "project")
    return (
      <Shell back={{ href: "/studio", label: "All studios" }}>
        <ProjectView id={view.id} onRecord={(project, space) => record({ project, space })} />
      </Shell>
    );
  return (
    <Shell>
      <Home />
    </Shell>
  );
}
