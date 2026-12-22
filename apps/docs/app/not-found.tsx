import { KunaiFox } from "@/components/brand/kunai-fox";
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="stage">
      <section className="stage-in stage-lost">
        <KunaiFox pose="oops" size={260} animated />
        <h1>Nothing at this address</h1>
        <p>The page may have moved. Search with Ctrl+K, or start again from home.</p>
        <div>
          <Link className="stage-button" href="/">
            Kunai home
          </Link>
          <Link href="/docs">Read the docs</Link>
        </div>
      </section>
    </main>
  );
}
