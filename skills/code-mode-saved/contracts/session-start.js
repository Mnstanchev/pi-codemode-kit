// Contracts for session-start (1.3) — run individually by bin/contract-check.js.
module.exports = [
  {
    name: "session-start-batch-of-three",
    test: async ({ script }) =>
      /Promise\.allSettled/.test(script) && /ctx_resume/.test(script) && /ctx_search/.test(script) && /list_projects/.test(script)
        ? null
        : "session-start must fan out resume+search+graph in ONE call batch (hard-gate contract)",
  },
  {
    name: "session-start-stores-resume",
    test: async ({ script }) => /store\(/.test(script) ? null : "session-start must store() its findings for later ctx_search",
  },
];
