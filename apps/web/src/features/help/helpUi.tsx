import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { RetryBoundary } from "../../components/RetryBoundary";
import { HelpSheet } from "./HelpSheet";

type OpenOptions = { requestId?: string; screenshot?: Blob | null };

type HelpUi = {
  openSheet(options?: OpenOptions): void;
};

const Ctx = createContext<HelpUi | null>(null);

/** Holds the help sheet for the whole website. Settings and the signed-out home page open it. */
export function HelpProvider({ children }: { children: ReactNode }) {
  const [sheet, setSheet] = useState<{
    requestId: string | null;
    screenshot: Blob | null;
  } | null>(null);

  const openSheet = useCallback((options: OpenOptions = {}) => {
    setSheet({
      requestId: options.requestId ?? null,
      screenshot: options.screenshot ?? null,
    });
  }, []);

  const value = useMemo(() => ({ openSheet }), [openSheet]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {sheet && (
        // Outside the page's boundary: a failed help query retries here, not app-wide.
        <RetryBoundary resetKey={sheet.requestId ?? "new"} quiet>
          <HelpSheet
            requestId={sheet.requestId}
            screenshot={sheet.screenshot}
            onClose={() => setSheet(null)}
          />
        </RetryBoundary>
      )}
    </Ctx.Provider>
  );
}

/** Outside the provider (a page rendered on its own in a test) nothing opens. */
const NO_HELP_UI: HelpUi = {
  openSheet: () => undefined,
};

export function useHelpUi(): HelpUi {
  return useContext(Ctx) ?? NO_HELP_UI;
}
