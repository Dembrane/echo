import {
	createContext,
	type PropsWithChildren,
	useCallback,
	useContext,
	useMemo,
	useState,
} from "react";
import type { MapFocus } from "@/features/report-v2/contract/present-map.gen";

export interface AskSelection {
	focus: MapFocus;
	label: string;
	prompt: string;
	count: number;
	sources?: string[];
}

/** Only UI state crosses project pages. The project layout owns the thread.
 * Page-specific controls are mounted into the dock from the active page and
 * disappear with it, without copying private selections into router state. */
interface AskSurface {
	enabled: boolean;
	opened: boolean;
	open: () => void;
	close: () => void;
	toggle: () => void;
	host: HTMLDivElement | null;
	mount: (slot: HTMLDivElement | null) => void;
	register: (project: string | null) => void;
	selection: AskSelection | null;
	prepare: (selection: AskSelection) => void;
	forget: (selection: AskSelection) => void;
}
const noop = () => {};
const AskContext = createContext<AskSurface>({
	close: noop,
	enabled: false,
	forget: noop,
	host: null,
	mount: noop,
	open: noop,
	opened: false,
	prepare: noop,
	register: noop,
	selection: null,
	toggle: noop,
});

export function ProjectAskProvider({ children }: PropsWithChildren) {
	const [project, setProject] = useState<string | null>(null);
	const [openFor, setOpenFor] = useState<string | null>(null);
	const [host, mount] = useState<HTMLDivElement | null>(null);
	const [selection, setSelection] = useState<AskSelection | null>(null);
	const forget = useCallback(
		(done: AskSelection) =>
			setSelection((current) => (current === done ? null : current)),
		[],
	);
	const register = useCallback((id: string | null) => {
		setProject(id);
		setSelection(null);
		setOpenFor((current) => (current === id ? current : null));
	}, []);
	const value = useMemo<AskSurface>(
		() => ({
			close: () => setOpenFor(null),
			enabled: !!project,
			forget,
			host,
			mount,
			open: () => setOpenFor(project),
			opened: !!project && project === openFor,
			prepare: (next) => {
				setSelection(next);
				setOpenFor(project);
			},
			register,
			selection,
			toggle: () =>
				setOpenFor((previous) => (previous === project ? null : project)),
		}),
		[project, openFor, host, register, selection, forget],
	);
	return <AskContext.Provider value={value}>{children}</AskContext.Provider>;
}
export const useProjectAsk = () => useContext(AskContext);
