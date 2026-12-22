import { KunaiFox } from "@/components/brand/kunai-fox";
import { SiteFrame } from "@/components/layout/site-frame";
import { Scene } from "@/components/stage/scene";
import { sceneSlots } from "@/lib/scene-slots";
import Link from "next/link";

export default function NotFound() {
  return (
    <SiteFrame>
      <main className="stage" id="content">
        <section className="stage-in stage-lost">
          {sceneSlots.lost ? (
            <Scene className="stage-lost__scene" art={sceneSlots.lost} first />
          ) : (
            <KunaiFox pose="oops" size={260} animated />
          )}
          <h1>Nothing at this address</h1>
          <p>The page may have moved. Use the search above, or start again from home.</p>
          <div>
            <Link className="stage-button" href="/">
              Kunai home
            </Link>
            <Link href="/docs">Read the docs</Link>
          </div>
        </section>
      </main>
    </SiteFrame>
  );
}
