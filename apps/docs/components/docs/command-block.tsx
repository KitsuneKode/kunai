import { CodeBlock, Pre } from "fumadocs-ui/components/codeblock";

/** One command with a copy button. It needs no highlighter, so none is downloaded. */
export function CommandBlock({ command }: { readonly command: string }) {
  return (
    <CodeBlock>
      <Pre>
        <code>
          <span className="line">{command}</span>
        </code>
      </Pre>
    </CodeBlock>
  );
}
