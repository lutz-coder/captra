// The request context a handler should use. For the demo, functions/api/_middleware.js puts an env with
// the demo database (and without AI keys) into context.data.env: every handler reads env through this.
export const scope = (context) => ({ ...context, env: (context.data && context.data.env) || context.env });
