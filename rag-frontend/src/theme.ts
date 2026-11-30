import { createTheme } from "@mui/material/styles";

export type ThemeMode = "light" | "dark";

// Colors that differ between modes live in CSS variables (see App.css),
// so the component overrides below work for both light and dark.
export function getTheme(mode: ThemeMode) {
  const dark = mode === "dark";

  return createTheme({
    palette: {
      mode,
      primary: dark
        ? { main: "#818cf8", light: "#a5b4fc", dark: "#6366f1", contrastText: "#ffffff" }
        : { main: "#4f46e5", light: "#818cf8", dark: "#4338ca", contrastText: "#ffffff" },
      secondary: { main: dark ? "#22d3ee" : "#0891b2" },
      success: { main: dark ? "#34d399" : "#059669" },
      error: { main: dark ? "#f87171" : "#dc2626" },
      warning: { main: dark ? "#fbbf24" : "#d97706" },
      info: { main: dark ? "#60a5fa" : "#2563eb" },
      background: dark
        ? { default: "#090d19", paper: "#0e1424" }
        : { default: "#f4f6fb", paper: "#ffffff" },
      text: dark
        ? { primary: "#e6e9f2", secondary: "#8b95ab" }
        : { primary: "#0f172a", secondary: "#5b6478" },
      divider: dark ? "rgba(148, 163, 184, 0.18)" : "rgba(15, 23, 42, 0.10)",
    },
    shape: { borderRadius: 12 },
    typography: {
      fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
      h4: { fontWeight: 700, letterSpacing: "-0.02em" },
      h5: { fontWeight: 700, letterSpacing: "-0.02em" },
      h6: { fontWeight: 700, letterSpacing: "-0.01em" },
      button: { textTransform: "none", fontWeight: 600 },
    },
    components: {
      MuiPaper: {
        styleOverrides: { root: { backgroundImage: "none" } },
      },

      MuiButton: {
  defaultProps: { disableElevation: true },
  styleOverrides: {
    root: { borderRadius: 10 },

    contained: {
      "&.MuiButton-containedPrimary": {
        background: "linear-gradient(135deg, #6366f1, #8b5cf6)",
        boxShadow: "0 4px 18px rgba(99, 102, 241, 0.35)",

        "&:hover": {
          background: "linear-gradient(135deg, #7377f5, #9b72f8)",
          boxShadow: "0 6px 24px rgba(99, 102, 241, 0.5)",
        },

        "&.Mui-disabled": {
          background: "var(--hover)",
          color: "var(--subtle)",
          boxShadow: "none",
        },
      },
    },

    outlined: {
      borderColor: "var(--border-strong)",
    },
  },
},

      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            backgroundColor: "var(--input-bg)",
            "& .MuiOutlinedInput-notchedOutline": { borderColor: "var(--border-strong)" },
            "&:hover .MuiOutlinedInput-notchedOutline": { borderColor: "var(--subtle)" },
            "&.Mui-focused": {
              boxShadow: "0 0 0 3px color-mix(in srgb, #6366f1 25%, transparent)",
            },
            "&.Mui-focused .MuiOutlinedInput-notchedOutline": { borderColor: "var(--primary)" },
          },
        },
      },

      MuiChip: {
        styleOverrides: {
          root: { fontWeight: 600 },
          outlined: { borderColor: "var(--border-strong)" },
        },
      },

      MuiTabs: {
        styleOverrides: {
          indicator: {
            height: 3,
            borderRadius: "3px 3px 0 0",
            background: "linear-gradient(90deg, #6366f1, #22d3ee)",
            boxShadow: "0 0 12px rgba(99, 102, 241, 0.7)",
          },
        },
      },

      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: "none",
            fontWeight: 600,
            minHeight: 48,
            color: "var(--muted)",
            "&.Mui-selected": { color: "var(--text)" },
          },
        },
      },

      MuiCard: {
        styleOverrides: {
          root: {
            backgroundColor: "var(--surface)",
            border: "1px solid var(--border)",
          },
        },
      },

      MuiAlert: { styleOverrides: { root: { borderRadius: 12 } } },

      MuiLinearProgress: {
        styleOverrides: {
          root: { borderRadius: 999, backgroundColor: "var(--hover)" },
          bar: { borderRadius: 999 },
        },
      },

      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            backgroundColor: dark ? "#1b2236" : "#0f172a",
            color: "#ffffff",
            fontSize: 12,
          },
        },
      },

      MuiDialog: {
        styleOverrides: {
          paper: { border: "1px solid var(--border)", borderRadius: 16 },
        },
      },

      MuiSnackbarContent: {
        styleOverrides: {
          root: {
            backgroundColor: dark ? "#1b2236" : "#0f172a",
            color: "#ffffff",
          },
        },
      },
    },
  });
}

// Backwards-compatible default export for code that still imports `theme`.
export const theme = getTheme("dark");