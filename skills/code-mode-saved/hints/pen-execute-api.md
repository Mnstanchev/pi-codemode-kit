# pen `execute` snippet — working form (verified 2026-xx)

No `console.log`, no `return` at top level. Use `Print(...)` for output.
`Print(...values)` — strings raw, objects as JSON. Snippet is not a function body.

```js
// read one node
Print(JSON.stringify(Get("c4u0q", {depth: 3})));

// walk the page; skipChildren like this
Get("page", (n, c) => { if (c.depth === 1) { c.skipChildren(); Print(n.id, n.name) } });

// mutate
Insert(parentId, {type:"frame", name:"X", layout:"vertical", gap:3, alignItems:"start"}); // returns new id -> hold in a global (no const) to reuse across calls
Update(nodeId, {gap:14});    // NOT for children; cannot change id/type/ref
Delete(nodeId);
Replace(nodeId, {...});

// image fill: no image node type. Use a rectangle + fill array; scale mode lives on the fill, not the node
Insert("box", {type:"rectangle", name:"Wordmark", width:179, height:46,
  fill:[{type:"image", url:"https://host/x.png", mode:"contain"}]});  // mode: cover|contain|stretch
```

Pitfalls seen:
- `imageScaleMode` on the node is ignored -> use `fill[].mode`.
- Child with `width:"fill_container"` inside a hug-sized parent collapses to 0. Give the shape an
  explicit width (measure text with the real font: PIL + Inter variable TTF, `set_variation_by_axes`).
- `Generate("remove-background" | "ai" | "svg")` is rate-limited per plan; when exhausted it returns a
  `pencil://deferred-generation/...` url. Leave it as is, do not retry. Workaround for white-bg logo on a
  dark header: strip white to alpha locally with PIL, save next to the .pen, reference
  `example-app-assets/foo.png` (doc-relative path, same convention as existing image fills).
