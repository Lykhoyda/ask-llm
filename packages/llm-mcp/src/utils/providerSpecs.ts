import type { probeCodexAppServer } from "@ask-llm/codex-mcp/executor";
import { PROVIDER_DEPRECATIONS, type ProviderName, type ProviderSpec } from "@ask-llm/shared";
import { INSTALL_HINTS, isProviderEligible, PROVIDERS } from "../constants.js";
import { loadProviderModule } from "./providerModules.js";
import { localProviderStates } from "./providerStates.js";

interface VersionSupportResult {
  available: boolean;
  message: string;
  remediation?: string;
}

export async function buildProviderSpecs({ includeCodexLoginMode = false, subscriptionOnly = false } = {}): Promise<
  ProviderSpec[]
> {
  const specs: ProviderSpec[] = [];
  for (const [key, config] of Object.entries(PROVIDERS)) {
    if (!isProviderEligible(config)) continue;

    const installHint = INSTALL_HINTS[key];
    let probeAvailability: ProviderSpec["probeAvailability"];
    if (config.availabilityModule && config.availabilityFn) {
      const moduleName = config.availabilityModule;
      const fnName = config.availabilityFn;
      probeAvailability = async () => {
        try {
          const mod = (await loadProviderModule(moduleName)) as Record<string, unknown>;
          const fn = mod[fnName] as (() => Promise<boolean>) | undefined;
          if (typeof fn !== "function") return false;
          return await fn();
        } catch {
          return false;
        }
      };
    }
    let assessVersion: ProviderSpec["assessVersion"];
    if (config.versionAssessmentModule && config.versionAssessmentFn) {
      const moduleName = config.versionAssessmentModule;
      const fnName = config.versionAssessmentFn;
      assessVersion = async (version, probeError) => {
        try {
          const mod = (await loadProviderModule(moduleName)) as Record<string, unknown>;
          const fn = mod[fnName] as
            | ((value: string | undefined, error: string | undefined) => VersionSupportResult)
            | undefined;
          if (typeof fn !== "function") {
            return {
              available: false,
              error: `version support assessment is unavailable for ${key}`,
              fix: installHint,
            };
          }
          const result = fn(version, probeError);
          return {
            available: result.available,
            ...(result.available ? {} : { error: result.message }),
            ...(result.remediation ? { fix: result.remediation } : {}),
          };
        } catch {
          return {
            available: false,
            error: `version support assessment failed for ${key}`,
            fix: installHint,
          };
        }
      };
    }
    let enrich: ProviderSpec["enrich"];
    if (config.enrichModule && config.enrichFn) {
      const moduleName = config.enrichModule;
      const fnName = config.enrichFn;
      enrich = async (ctx) => {
        try {
          const mod = (await loadProviderModule(moduleName)) as Record<string, unknown>;
          const fn = mod[fnName] as ProviderSpec["enrich"] | undefined;
          if (typeof fn !== "function") return undefined;
          return await fn(ctx);
        } catch {
          return undefined;
        }
      };
    }

    specs.push({
      key,
      name: config.name,
      command: config.command,
      installHint,
      retiredNotice: PROVIDER_DEPRECATIONS[key as ProviderName],
      probeAvailability,
      availabilitySuccess: config.availabilitySuccess,
      availabilityFailure: config.availabilityFailure,
      assessVersion,
      enrich,
      localStates: async (ctx) => {
        const local = await localProviderStates(key, { ...ctx, includeCodexLoginMode, subscriptionOnly });
        // Scoped QA uses the direct login-status result and never starts the optional catalog session.
        if (subscriptionOnly || !config.appServerProbeFn || !ctx.cliPath || !local.cliLogin) return local;
        try {
          const mod = (await loadProviderModule(config.executorModule)) as Record<string, unknown>;
          const probe = mod[config.appServerProbeFn] as typeof probeCodexAppServer | undefined;
          const result = await probe?.({
            cliPath: ctx.cliPath,
            pathEnv: ctx.pathEnv,
            pinnedId: config.defaultModel,
            fallbackMode: local.cliLogin.mode,
          });
          if (!result) return local;
          if ("skipped" in result)
            return { ...local, cliLogin: { ...local.cliLogin, appServerSkipped: result.skipped } };
          return { ...local, ...result };
        } catch {
          return local;
        }
      },
    });
  }
  return specs;
}
