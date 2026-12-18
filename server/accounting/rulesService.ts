import path from "path";
import { spawn } from "child_process";
import { runtimeConfig } from "../config/runtimeConfig";

interface PythonRulesResult {
  reports?: any[];
  [key: string]: any;
}

export function runPythonRulesEngine(payload: Record<string, any>): Promise<PythonRulesResult> {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(process.cwd(), "python", "scf_rules_engine.py");
    const pythonBin = runtimeConfig.getConfig().pythonBin;
    const proc = spawn(pythonBin, [scriptPath], { stdio: ["pipe", "pipe", "pipe"] });

    let stdout = "";
    let stderr = "";

    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      reject(new Error("Python rules engine timed out."));
    }, 10000);

    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(stderr || `Python rules engine exited with code ${code}`));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (e: any) {
        reject(new Error(`Failed to parse Python rules engine output: ${e.message}`));
      }
    });

    proc.stdin.write(JSON.stringify(payload));
    proc.stdin.end();
  });
}

export async function validateEntriesDeterministic(
  entries: any[],
  fiscalYear: number = 2024
): Promise<any[]> {
  if (!entries || entries.length === 0) return [];
  const res = await runPythonRulesEngine({
    action: "validate_entries",
    fiscalYear,
    entries,
  });
  return Array.isArray(res.reports) ? res.reports : [];
}
