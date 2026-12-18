# Adapter: Next.js App Router

Target: Next.js App Router, TypeScript strict, React 19, CSS Modules reading `var(--t-*)` tokens. Written against Next 16. Other targets get their own file beside this one, not a new skill.

## Script options
| Option | Meaning |
|---|---|
| `--out <dir>` | Staging folder. Required. Laid out like `site/`. Runs into the same folder add up: `content/copy.json` there is read and extended. |
| `--site <dir>` | The repo's `site/`, read only: `styles/tokens.css` (token names, light hex values), `content/copy.json` (starting copy), `content/brand.gen.json` (brand name for `{brand}`). Without it the token check is skipped. |
| `--name <Name>` | Base component name. Default: the board id. |
| `--split a,b` | Also make these nested parts components. |
| `--whole` | No split. Use for galleries that show one thing in several states side by side. |
| `--adapter next-app-router` | The default and only adapter. |

## What lands where
| Output | Goes to |
|---|---|
| `components/<Name>/<Name>.tsx` | Same path in `site/`. Named export `<Name>`. |
| `components/<Name>/<Name>.module.css` | Beside it. Only when a class is used. |
| `components/<Base>/fixtures.ts` | Beside the base component until real data replaces it. |
| `content/copy.json` | Merge the new top-level keys into `site/content/copy.json`. Components read `import { copy } from "@/lib/copy"` then `const t = copy.<key>`. |
| `public/<base>/…` | `site/public/<base>/`. |
| `_proto/`, `CONVERT.md` | Stay in staging. Never commit them. |

## Board mode paths
| Output | Goes to |
|---|---|
| `components/<Pascal(id)>/<Pascal(id)>.tsx` and `.module.css` | Same path in `site/`. One per board component. Children are imported from `@/components/<Child>/<Child>`. |
| `components/shared/<Name>/` | `site/components/shared/<Name>/`. From `shared/<path>` on the board (`shared/grind-dial/dial.html` is `GrindDialDial`). A `.tsx` when the include has markup, else only `<Name>.module.css`, imported for its side effect or as `<name>Styles`. |
| `components/components.map.json` | `site/components/components.map.json`. Commit it with the components. `map-check.mjs` reads it from there. |
| `_proto/convert/<Name>.md`, `_proto/board/` | Stay in staging. |

Board mode converts each component with `--whole`. A framed child (`pb-use` with `w` and `h`) renders in the flow; its frame size is a to-do in the parent's report.

## Conventions the script follows
- One folder per component; styles read only `var(--t-*)`. A hex value left in a module breaks the repo's single-source rule (hex lives only in tokens.css); CONVERT.md lists each one.
- Copy keys: `copy.<component>.<slug>` for the component's own part, `copy.<component>.<part>.<slug>` for nested parts. Slugs come from the element's first class, else its tag, plus the attribute name for alt or aria-label.
- Inline style custom properties are typed with `as CSSProperties`.
- Internal `<a href="/…">` becomes `next/link`. Local images with a known size become `next/image`.
- `data-part` stays in the markup; `data-part-label` is dropped. The visual check uses `data-part`.
- Fixed `id` attributes stay; switch to `useId()` where a component can render twice.

## After copying into the repo
1. Work the CONVERT.md checklist.
2. `pnpm -C site typecheck`, `lint`, `build`.
3. Put the component on a route, start the build, and run the visual check against the prototype at 375 and 1440 px.
4. For a feature (not core) component, move it under `site/features/<id>/` with its own `copy.json`, as docs/ARCHITECTURE.md says. The script does not do this yet.

## Known limits
- Selectors that mix classes from two split components cannot work under CSS Modules. The script places them in the subject's module and flags them. Pass a className or a data attribute down, or convert with `--whole`.
- Galleries of states (`state-empty`, `state-error`, …) split into near-copies with duplicated CSS. Prefer `--whole`, then make one component with a state prop.
- Markup built by a prototype script is not in the skeleton. Its CSS sits in `_proto/unused.css`.
