// What the plugin's buttons run. Each call is listed in manifest.json's "calls"; the "Say hello"
// button in its "ui.toolbar" runs `hello`, and PaperStack shows the answer's message as a toast.
export const calls = {
  hello: async () => ({ message: 'Hello from {{name}}' }),
};
