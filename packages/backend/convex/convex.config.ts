import auth from "@convex-dev/auth/convex.config.js";
import google from "@convex-dev/auth/components/google/convex.config.js";
import password from "@convex-dev/auth/components/password/convex.config.js";
import username from "@convex-dev/auth/components/username/convex.config.js";
import mcp from "@convex-dev/mcp/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import staticHosting from "@convex-dev/static-hosting/convex.config";
import { defineApp } from "convex/server";
import { platform } from "@disposabl-kit/server/platforms.ts";
import { environment, googleConfigured } from "@disposabl-kit/server/components.ts";

const app = defineApp({
  env: {
    ...environment,
  },
});

app.use(staticHosting);
app.use(auth);
app.use(password);
app.use(username);
app.use(rateLimiter);
app.use(mcp);
if (googleConfigured) {
  app.use(google, {
    httpPrefix: platform.authentication && platform.frontend ? "/oauth/google" : undefined,
    env: {
      CLIENT_ID: app.env.AUTH_GOOGLE_CLIENT_ID,
      CLIENT_SECRET: app.env.AUTH_GOOGLE_CLIENT_SECRET,
    },
  });
}

export default app;
