import pkg from "./package.json" with { type: "json" };
import { extensionConfig } from "../../vite.config.base";

export default extensionConfig(pkg);
