import { useEffect, useState } from "react";
import {
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    InputAdornment,
    Stack,
    TextField,
    Typography,
} from "@mui/material";
import { Eye, EyeOff, X } from "lucide-react";
import type { Credential } from "../types";

type Props = {
    open: boolean;
    initial?: Credential | null;
    onClose: () => void;
    onSave: (value: Omit<Credential, "id" | "createdAt" | "updatedAt">) => void;
};

export default function CredentialDialog({ open, initial, onClose, onSave }: Props) {
    const [form, setForm] = useState({
        title: "",
        username: "",
        password: "",
        ipAddress: "",
        notes: "",
    });
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        if (open)
            setForm(
                initial
                    ? {
                          title: initial.title,
                          username: initial.username,
                          password: initial.password,
                          ipAddress: initial.ipAddress,
                          notes: initial.notes,
                      }
                    : { title: "", username: "", password: "", ipAddress: "", notes: "" }
            );
        setVisible(false);
    }, [open, initial]);

    const update = (key: keyof typeof form, value: string) => setForm((old) => ({ ...old, [key]: value }));
    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        if (!form.title.trim()) return;
        onSave(form);
    };

    return (
        <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
            <Box component="form" onSubmit={submit}>
                <DialogTitle
                    component="div"
                    sx={{
                        display: "flex",
                        alignItems: "flex-start",
                        justifyContent: "space-between",
                        gap: 2,
                        px: 3,
                        pt: 2.5,
                        pb: 1,
                    }}
                >
                    <Box>
                        <Typography variant="h2" component="h2">
                            {initial ? "Edit credential" : "Add credential"}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                            Store the login details in your encrypted vault.
                        </Typography>
                    </Box>
                    <IconButton type="button" size="small" onClick={onClose} aria-label="Close">
                        <X size={19} />
                    </IconButton>
                </DialogTitle>
                <DialogContent sx={{ px: 3, pt: 1.5 }}>
                    <Stack spacing={2}>
                        <TextField
                            label="Title"
                            value={form.title}
                            onChange={(event) => update("title", event.target.value)}
                            placeholder="e.g. Production Server"
                            required
                            autoFocus
                            slotProps={{ htmlInput: { maxLength: 100 } }}
                        />
                        <TextField
                            label="Username"
                            value={form.username}
                            onChange={(event) => update("username", event.target.value)}
                            placeholder="Enter username"
                            autoComplete="off"
                        />
                        <TextField
                            label="Password"
                            type={visible ? "text" : "password"}
                            value={form.password}
                            onChange={(event) => update("password", event.target.value)}
                            placeholder="Enter password"
                            autoComplete="new-password"
                            slotProps={{
                                input: {
                                    endAdornment: (
                                        <InputAdornment position="end">
                                            <IconButton
                                                type="button"
                                                size="small"
                                                edge="end"
                                                onClick={() => setVisible((current) => !current)}
                                                aria-label={visible ? "Hide password" : "Show password"}
                                            >
                                                {visible ? <EyeOff size={17} /> : <Eye size={17} />}
                                            </IconButton>
                                        </InputAdornment>
                                    ),
                                },
                            }}
                        />
                        <TextField
                            label="IP address"
                            value={form.ipAddress}
                            onChange={(event) => update("ipAddress", event.target.value)}
                            placeholder="e.g. 192.168.1.10"
                        />
                        <TextField
                            label="Notes"
                            value={form.notes}
                            onChange={(event) => update("notes", event.target.value)}
                            placeholder="Additional information..."
                            multiline
                            rows={3}
                        />
                    </Stack>
                </DialogContent>
                <DialogActions sx={{ px: 3, pt: 1, pb: 2.5, gap: 1 }}>
                    <Button type="button" variant="outlined" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="submit" variant="contained">
                        {initial ? "Save changes" : "Save credential"}
                    </Button>
                </DialogActions>
            </Box>
        </Dialog>
    );
}
