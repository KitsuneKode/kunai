# Discord Rich Presence assets for versions before 0.5.0

Those versions ask Discord for the uploaded picture `kunai`, so the upload in the Discord Developer
Portal has to stay. `kunai.svg` is its source and `kunai.png` the 1024×1024 export.

Later versions use the pictures in `apps/docs/public/brand/discord/`, which the website serves. See
`.docs/presence-integrations.md`.

```sh
rsvg-convert -w 1024 -h 1024 apps/cli/assets/discord/kunai.svg -o apps/cli/assets/discord/kunai.png
```
