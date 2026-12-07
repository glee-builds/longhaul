// Loads the built-in exercises, programs and spoken lines.
import { programPictures } from "./engine/programs.js";

export async function loadData(base = "data/") {
  const getJson = async (path) => {
    const res = await fetch(base + path);
    if (!res.ok) throw new Error(`Could not load ${path} (${res.status}).`);
    return res.json();
  };
  const [{ exercises }, lines, index] = await Promise.all([
    getJson("exercises.json"), getJson("lines.json"), getJson("programs/index.json"),
  ]);
  const programs = await Promise.all(index.programs.map((id) => getJson(`programs/${id}.json`)));
  const exercisesById = Object.fromEntries(exercises.map((e) => [e.id, e]));
  return {
    exercises, exercisesById,
    programPics: programPictures(programs, (id) => !!exercisesById[id]?.images?.length, (id) => exercisesById[id]?.images?.[0] ?? id), // programId -> exerciseId
    programs, programsById: Object.fromEntries(programs.map((p) => [p.id, p])),
    lines,
  };
}
