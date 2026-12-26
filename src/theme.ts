import { createTheme } from "@mui/material/styles";

/**
 * "Paper" color tokens: warm, low-glare sheet tones with ink-blue accents.
 * These are the single source of truth for color in the app; MUI's palette
 * maps onto them and component overrides reference them directly.
 */
export const paperTokens = {
    canvas: "#f3efe6",
    sheet: "#fffdf8",
    sheetMuted: "#faf6ee",
    sheetHover: "#f6f1e7",
    ink: "#24211c",
    inkSoft: "#625c52",
    inkFaint: "#918a7d",
    rule: "#e5ddcf",
    ruleStrong: "#d3c8b5",
    accent: "#3f5b8b",
    accentDark: "#2c4268",
    accentSoft: "#e8eef6",
    positive: "#2e7d46",
    danger: "#b3261e",
} as const;

export const theme = createTheme({
    palette: {
        mode: "light",
        primary: {
            main: paperTokens.accent,
            dark: paperTokens.accentDark,
            light: paperTokens.accentSoft,
            contrastText: "#ffffff",
        },
        secondary: {
            main: "#7a6248",
        },
        background: {
            default: paperTokens.canvas,
            paper: paperTokens.sheet,
        },
        text: {
            primary: paperTokens.ink,
            secondary: paperTokens.inkSoft,
            disabled: paperTokens.inkFaint,
        },
        divider: paperTokens.rule,
        success: {
            main: paperTokens.positive,
        },
        error: {
            main: paperTokens.danger,
        },
        info: {
            main: paperTokens.accent,
        },
    },
    shape: {
        borderRadius: 12,
    },
    typography: {
        fontFamily: '"Roboto", "Helvetica", "Arial", sans-serif',
        h1: {
            fontSize: "1.75rem",
            fontWeight: 700,
            letterSpacing: "-0.02em",
            lineHeight: 1.2,
        },
        h2: {
            fontSize: "1.25rem",
            fontWeight: 700,
            letterSpacing: "-0.015em",
            lineHeight: 1.3,
        },
        subtitle2: {
            fontSize: "0.8125rem",
            fontWeight: 600,
        },
        body1: {
            fontSize: "0.875rem",
        },
        body2: {
            fontSize: "0.8125rem",
        },
        caption: {
            fontSize: "0.6875rem",
            lineHeight: 1.5,
        },
        button: {
            textTransform: "none",
            fontWeight: 600,
            letterSpacing: "0.01em",
        },
    },
    components: {
        MuiCssBaseline: {
            styleOverrides: {
                body: {
                    backgroundColor: paperTokens.canvas,
                    color: paperTokens.ink,
                },
            },
        },
        MuiPaper: {
            defaultProps: {
                elevation: 0,
            },
            styleOverrides: {
                root: {
                    backgroundImage: "none",
                    borderColor: paperTokens.rule,
                },
            },
        },
        MuiAppBar: {
            defaultProps: {
                elevation: 0,
                color: "transparent",
            },
            styleOverrides: {
                root: {
                    backgroundColor: paperTokens.sheet,
                    backgroundImage: "none",
                    borderBottom: `1px solid ${paperTokens.rule}`,
                    color: paperTokens.ink,
                },
            },
        },
        MuiButton: {
            defaultProps: {
                disableElevation: true,
            },
            styleOverrides: {
                root: {
                    borderRadius: 10,
                    minHeight: 38,
                    paddingInline: 14,
                },
                contained: {
                    boxShadow: "0 1px 2px rgba(36, 33, 28, 0.14)",
                    "&:hover": {
                        boxShadow: "0 2px 6px rgba(36, 33, 28, 0.18)",
                    },
                },
                outlined: {
                    borderColor: paperTokens.ruleStrong,
                    backgroundColor: paperTokens.sheet,
                    "&:hover": {
                        borderColor: paperTokens.inkFaint,
                        backgroundColor: paperTokens.sheetMuted,
                    },
                },
                text: {
                    paddingInline: 10,
                },
            },
        },
        MuiIconButton: {
            styleOverrides: {
                root: {
                    borderRadius: 8,
                    color: paperTokens.inkSoft,
                    "&:hover": {
                        backgroundColor: paperTokens.sheetHover,
                        color: paperTokens.ink,
                    },
                },
            },
        },
        MuiTextField: {
            defaultProps: {
                size: "small",
                fullWidth: true,
            },
        },
        MuiInputLabel: {
            styleOverrides: {
                root: {
                    fontSize: "0.875rem",
                },
            },
        },
        MuiOutlinedInput: {
            styleOverrides: {
                root: {
                    borderRadius: 10,
                    backgroundColor: paperTokens.sheet,
                    "& .MuiOutlinedInput-notchedOutline": {
                        borderColor: paperTokens.ruleStrong,
                    },
                    "&:hover .MuiOutlinedInput-notchedOutline": {
                        borderColor: paperTokens.inkFaint,
                    },
                    "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
                        borderColor: paperTokens.accent,
                        borderWidth: 1,
                    },
                    "&.Mui-focused": {
                        boxShadow: "0 0 0 3px rgba(63, 91, 139, 0.14)",
                    },
                },
            },
        },
        MuiTableCell: {
            styleOverrides: {
                root: {
                    borderColor: paperTokens.rule,
                    padding: "10px 16px",
                    fontSize: "0.8125rem",
                },
                head: {
                    height: 44,
                    paddingTop: 0,
                    paddingBottom: 0,
                    backgroundColor: paperTokens.sheetMuted,
                    color: paperTokens.inkSoft,
                    fontSize: "0.6875rem",
                    fontWeight: 700,
                    letterSpacing: "0.05em",
                    textTransform: "uppercase",
                    whiteSpace: "nowrap",
                },
                body: {
                    height: 68,
                },
            },
        },
        MuiTableRow: {
            styleOverrides: {
                root: {
                    "&.MuiTableRow-hover:hover": {
                        backgroundColor: paperTokens.sheetMuted,
                    },
                    "&:last-of-type td": {
                        borderBottom: 0,
                    },
                },
            },
        },
        MuiTooltip: {
            defaultProps: {
                arrow: true,
            },
            styleOverrides: {
                tooltip: {
                    backgroundColor: paperTokens.ink,
                    fontSize: "0.6875rem",
                },
            },
        },
        MuiChip: {
            styleOverrides: {
                root: {
                    borderRadius: 8,
                    fontWeight: 500,
                    fontSize: "0.75rem",
                },
            },
        },
        MuiAlert: {
            styleOverrides: {
                root: {
                    borderRadius: 10,
                    fontSize: "0.75rem",
                    alignItems: "center",
                },
            },
        },
        MuiDialog: {
            styleOverrides: {
                paper: {
                    borderRadius: 16,
                    border: `1px solid ${paperTokens.rule}`,
                    backgroundColor: paperTokens.sheet,
                    boxShadow: "0 24px 64px rgba(36, 33, 28, 0.22)",
                },
            },
        },
        MuiMenu: {
            styleOverrides: {
                paper: {
                    borderRadius: 12,
                    border: `1px solid ${paperTokens.rule}`,
                    backgroundColor: paperTokens.sheet,
                    boxShadow: "0 14px 36px rgba(36, 33, 28, 0.16)",
                },
                list: {
                    padding: "6px",
                },
            },
        },
        MuiMenuItem: {
            styleOverrides: {
                root: {
                    gap: 10,
                    borderRadius: 8,
                    padding: "8px 10px",
                    fontSize: "0.8125rem",
                    color: paperTokens.ink,
                    "&:hover": {
                        backgroundColor: paperTokens.sheetHover,
                    },
                },
            },
        },
    },
});
