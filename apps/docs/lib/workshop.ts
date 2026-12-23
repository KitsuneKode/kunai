/**
 * The other things KitsuneKode makes, listed in the footer.
 *
 * Curated by hand, not read off the GitHub org: a profile fills up with forks,
 * experiments and coursework. Every entry is a maintained repository, checked
 * when added. `portless` is absent because it is a fork.
 */

const OWNER = "https://github.com/KitsuneKode";

export type WorkshopProject = {
  /** The GitHub repository name under KitsuneKode. */
  readonly repo: string;
  readonly name: string;
  /** Its website, or its repository when it has none. */
  readonly url: string;
};

const project = (repo: string, name: string, url = `${OWNER}/${repo}`): WorkshopProject => ({
  repo,
  name,
  url,
});

export const workshop: readonly WorkshopProject[] = [
  project("js-questions-lab", "JS Questions Lab", "https://jsquestionslab.kitsunekode.in"),
  project("sweep", "sweep", "https://sweep.kitsunekode.in"),
  project("nvchad-themes", "NvChad Themes"),
  project("kittymux", "kittymux", "https://kittymux.kitsunekode.in"),
  project("kuwai", "kuwai"),
  project("run-cli", "run-cli"),
];
