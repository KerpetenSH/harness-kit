import { RunService } from "../../src/index.ts";
import { TwinSource } from "./TwinSource.ts";

@RunService("test:twin")
export class TwinSourceDouble extends TwinSource {}
