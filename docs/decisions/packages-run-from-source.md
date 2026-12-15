# Workspace packages run from their TypeScript source (task 01)

`core/` and `packages/` are never built. Node loads their `.ts` files directly (type stripping) in the server image, Vitest in the tests, and Next.js transpiles the `everywhere` ones for the page. So: relative imports end in `.ts`, and only erasable syntax is allowed (`erasableSyntaxOnly`: no `enum`, `namespace`, parameter properties). The Nest apps are the only compiled code, and they import the packages as external modules.

**Why:** bundling the packages into the Nest apps also bundled `pg` into an ES module, which broke its `require` calls at start. Loading the packages from source keeps each one resolving its own dependencies, needs no build step, and `apps/migrate` runs with no build at all.
