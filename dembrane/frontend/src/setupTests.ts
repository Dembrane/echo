import { configure } from "@testing-library/react";

// findBy* and waitFor give up after 1 s by default, which a loaded machine overruns.
configure({ asyncUtilTimeout: 5_000 });
