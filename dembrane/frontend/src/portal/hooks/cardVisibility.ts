import { createContext } from "react";

/** Opening the agenda hides the deck without unmounting its drafts or recorder. */
export const CardVisible = createContext(true);
