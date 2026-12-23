import { codeMetadata } from "@/lib/code-metadata";
import Link from "next/link";

function providerName(id: string): string {
  return codeMetadata.providers.find((provider) => provider.id === id)?.displayName ?? id;
}

function ProviderOrder({ ids }: { readonly ids: readonly string[] }) {
  return (
    <ol className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
      {ids.map((id) => (
        <li key={id}>
          <Link
            href={`/docs/users/providers#${id}`}
            className="underline decoration-1 underline-offset-4"
          >
            {providerName(id)}
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function ProviderOrderTable() {
  const rows = [
    { lane: "Films and series", metadata: codeMetadata.providerDefaults.series },
    { lane: "Anime", metadata: codeMetadata.providerDefaults.anime },
    { lane: "YouTube", metadata: codeMetadata.providerDefaults.youtube },
  ];

  return (
    <div className="not-prose overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left">
            <th className="py-2 pr-4 font-medium">For</th>
            <th className="py-2 pr-4 font-medium">First</th>
            <th className="py-2 font-medium">Then, in this order</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.lane} className="border-fd-border/50 border-b align-top">
              <td className="py-3 pr-4 font-medium whitespace-nowrap">{row.lane}</td>
              <td className="py-3 pr-4">
                <ProviderOrder ids={[row.metadata.defaultProvider]} />
              </td>
              <td className="py-3">
                <ProviderOrder
                  ids={row.metadata.order.filter((id) => id !== row.metadata.defaultProvider)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
