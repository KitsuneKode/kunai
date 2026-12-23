import { KunaiFox } from "@/components/brand/kunai-fox";

export function NavTitle() {
  return (
    <span className="wordmark">
      {/* `compact` loads the 96px still: the pose masters collapse into a smudge at this size. */}
      <KunaiFox pose="idle" size={34} compact />
      Kunai
    </span>
  );
}
