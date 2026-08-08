import { join } from "@tauri-apps/api/path";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  createRenderProfileDocument,
  renderProfileFilename,
} from "./renderProfiler";

type RenderProfileDocument = ReturnType<typeof createRenderProfileDocument>;

export interface PersistRenderProfileInput {
  outputFolder: string;
  outputFilename: string;
  document: RenderProfileDocument;
}

export interface RenderProfilePersistenceDependencies {
  joinPath: (...paths: string[]) => Promise<string>;
  writeText: (path: string, contents: string) => Promise<void>;
}

export type PersistRenderProfileResult =
  | { saved: true; path: string }
  | { saved: false; error: string };

const defaultDependencies: RenderProfilePersistenceDependencies = {
  joinPath: join,
  writeText: writeTextFile,
};

export async function persistRenderProfile(
  input: PersistRenderProfileInput,
  dependencies: RenderProfilePersistenceDependencies = defaultDependencies,
): Promise<PersistRenderProfileResult> {
  try {
    const path = await dependencies.joinPath(
      input.outputFolder,
      renderProfileFilename(input.outputFilename),
    );
    await dependencies.writeText(path, JSON.stringify(input.document, null, 2));
    return { saved: true, path };
  } catch (error) {
    return {
      saved: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
