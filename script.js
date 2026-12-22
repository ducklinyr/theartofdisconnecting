const PLAYER_STORAGE_KEY = "oak-tree-leaderboard-players";
const LEADERBOARD_TABLE = "leaderboard_players";
const defaultPlayers = [
    {name: "Member 1", score: 0},
    {name: "Member 2", score: 0},
    {name: "Member 3", score: 0},
    {name: "Member 4", score: 0},
    {name: "Member 5", score: 0}
];
const previousDefaultNames = new Map([
    ["", "Member 1"],
    ["", "Member 2"],
    ["", "Member 3"],
    ["", "Member 4"],
    ["", "Member 5"]
]);

function createPlayerId() {
    return crypto.randomUUID();
}

function loadPlayers() {
    try {
        const savedPlayers = JSON.parse(
            localStorage.getItem(PLAYER_STORAGE_KEY) || "null"
        );
        if (!Array.isArray(savedPlayers)) {
            return defaultPlayers.map(player => ({
                ...player,
                id: createPlayerId()
            }));
        }

        return savedPlayers
            .filter(player =>
                player &&
                typeof player.name === "string" &&
                Number.isFinite(player.score)
            )
            .map(player => {
                const defaultName = previousDefaultNames.get(
                    player.name.trim().toLocaleLowerCase()
                );
                return {
                    id: typeof player.id === "string" ?
                        player.id : createPlayerId(),
                    name: defaultName || player.name,
                    score: Math.max(0, player.score)
                };
            });
    } catch (error) {
        console.error("Could not read saved leaderboard data:", error);
        return defaultPlayers.map(player => ({
            ...player,
            id: createPlayerId()
        }));
    }
}

let players = loadPlayers();
const leaderboardClient = window.oakTreeSupabaseClient;
let leaderboardReady = Promise.resolve(false);
let leaderboardLoadError = null;
let leaderboardEditingUnlocked = false;

function saveLocalPlayers() {
    try {
        localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(players));
        return true;
    } catch (error) {
        console.error("Could not save leaderboard data:", error);
        return false;
    }
}

function setLeaderboardStatus(message, state = "") {
    const status = document.getElementById("leaderboardStatus");
    if (!status) return;

    status.textContent = message;
    status.dataset.state = state;
}

function setLeaderboardGateMessage(message, state = "") {
    const messageElement = document.getElementById(
        "leaderboardGateMessage"
    );
    if (!messageElement) return;

    messageElement.textContent = message;
    messageElement.dataset.state = state;
}

function setLeaderboardEditingUnlocked(unlocked, password, passwordToggle) {
    leaderboardEditingUnlocked = unlocked;
    password.disabled = unlocked;
    passwordToggle.disabled = unlocked;
    document.getElementById("unlockLeaderboard").hidden = unlocked;
    document.getElementById("lockLeaderboard").hidden = !unlocked;
    document.getElementById("resetScoresButton").hidden = !unlocked;
    document.getElementById("addPlayerPanel").hidden = !unlocked;

    password.value = "";
    password.type = "password";
    passwordToggle.textContent = "Show password";
    passwordToggle.setAttribute("aria-pressed", "false");
    render();
}

function initializeLeaderboardGate() {
    const form = document.getElementById("leaderboardGateForm");
    if (!form) return;

    const password = document.getElementById("leaderboardAdminPassword");
    const passwordToggle = document.getElementById(
        "leaderboardPasswordToggle"
    );
    const lockButton = document.getElementById("lockLeaderboard");

    passwordToggle.addEventListener("click", () => {
        const shouldShowPassword = password.type === "password";
        password.type = shouldShowPassword ? "text" : "password";
        passwordToggle.textContent = shouldShowPassword
            ? "Hide password" : "Show password";
        passwordToggle.setAttribute(
            "aria-pressed",
            String(shouldShowPassword)
        );
    });

    form.addEventListener("submit", event => {
        event.preventDefault();
        if (typeof ADMIN_PASSWORD === "undefined") {
            setLeaderboardGateMessage(
                "The admin password is not configured.",
                "error"
            );
            return;
        }

        if (password.value !== ADMIN_PASSWORD) {
            setLeaderboardGateMessage("Incorrect password.", "error");
            password.select();
            return;
        }

        setLeaderboardEditingUnlocked(true, password, passwordToggle);
        setLeaderboardGateMessage(
            "Editing unlocked. This page-only gate can be bypassed.",
            "success"
        );
    });

    lockButton.addEventListener("click", () => {
        setLeaderboardEditingUnlocked(false, password, passwordToggle);
        setLeaderboardGateMessage("Leaderboard editing is locked.");
    });
}

function requireLeaderboardEditingUnlocked() {
    if (leaderboardEditingUnlocked) return true;

    setLeaderboardGateMessage(
        "Enter the admin password to edit the leaderboard.",
        "error"
    );
    return false;
}

function getLeaderboardErrorMessage(error) {
    if (error.code === "PGRST205" || error.code === "42P01") {
        return "The shared leaderboard table is missing. Run leaderboard-setup.sql in Supabase SQL Editor, then refresh.";
    }

    return `Could not access the shared leaderboard: ${error.message}`;
}

function normalizeRemotePlayers(rows) {
    if (!Array.isArray(rows) || rows.some(player =>
        !player ||
        typeof player.id !== "string" ||
        typeof player.name !== "string" ||
        !Number.isInteger(player.score) ||
        player.score < 0
    )) {
        throw new Error("The shared leaderboard data is invalid.");
    }

    return rows.map(player => ({
        id: player.id,
        name: player.name,
        score: player.score
    }));
}

async function fetchSharedPlayers() {
    const {data, error} = await leaderboardClient
        .from(LEADERBOARD_TABLE)
        .select("id, name, score");
    if (error) throw error;
    return normalizeRemotePlayers(data);
}

function applyRemotePlayer(payload) {
    if (payload.eventType === "DELETE") {
        players = players.filter(player => player.id !== payload.old.id);
    } else {
        const [updatedPlayer] = normalizeRemotePlayers([payload.new]);
        const existingIndex = players.findIndex(player =>
            player.id === updatedPlayer.id
        );
        if (existingIndex === -1) {
            players.push(updatedPlayer);
        } else {
            players[existingIndex] = updatedPlayer;
        }
    }

    saveLocalPlayers();
    render();
}

async function initializeLeaderboard() {
    if (!leaderboardClient) {
        leaderboardLoadError = new Error(
            "The Supabase client could not be initialized."
        );
        setLeaderboardStatus(
            getLeaderboardErrorMessage(leaderboardLoadError),
            "error"
        );
        return false;
    }

    setLeaderboardStatus("Loading the shared leaderboard...");

    try {
        let sharedPlayers = await fetchSharedPlayers();
        if (sharedPlayers.length === 0 && players.length > 0) {
            const {data, error} = await leaderboardClient
                .from(LEADERBOARD_TABLE)
                .insert(players)
                .select("id, name, score");

            if (error && error.code !== "23505") throw error;
            sharedPlayers = error
                ? await fetchSharedPlayers()
                : normalizeRemotePlayers(data);
        }

        players = sharedPlayers;
        saveLocalPlayers();
        render();
        setLeaderboardStatus("Shared leaderboard loaded; connecting live updates...");

        leaderboardClient
            .channel("shared-leaderboard")
            .on(
                "postgres_changes",
                {
                    event: "*",
                    schema: "public",
                    table: LEADERBOARD_TABLE
                },
                applyRemotePlayer
            )
            .subscribe(status => {
                if (status === "SUBSCRIBED") {
                    setLeaderboardStatus("Shared leaderboard updates are live.");
                } else if (
                    status === "CHANNEL_ERROR" ||
                    status === "TIMED_OUT"
                ) {
                    console.error(
                        "Live leaderboard updates are unavailable:",
                        status
                    );
                    setLeaderboardStatus(
                        "Leaderboard loaded, but live updates are unavailable.",
                        "error"
                    );
                }
            });

        return true;
    } catch (error) {
        leaderboardLoadError = error;
        console.error("Could not load the shared leaderboard:", error);
        setLeaderboardStatus(
            getLeaderboardErrorMessage(error),
            "error"
        );
        render();
        return false;
    }
}

async function requireSharedLeaderboard() {
    if (!await leaderboardReady) {
        throw leaderboardLoadError ||
            new Error("The shared leaderboard is unavailable.");
    }
}

function replacePlayer(updatedPlayer) {
    players = players.map(player =>
        player.id === updatedPlayer.id ? updatedPlayer : player
    );
    saveLocalPlayers();
    render();
}

function showLeaderboardSaveError(error) {
    console.error("Could not save the shared leaderboard change:", error);
    setLeaderboardStatus(
        getLeaderboardErrorMessage(error),
        "error"
    );
}

function findLeaderboardMember(name) {
    const normalizedName = name.trim().toLocaleLowerCase();
    return players.find(player =>
        player.name.trim().toLocaleLowerCase() === normalizedName
    ) || null;
}

window.findLeaderboardMemberName = async name => {
    await requireSharedLeaderboard();
    return findLeaderboardMember(name)?.name || null;
};

async function adjustSharedScore(player, pointsDelta) {
    const {data, error} = await leaderboardClient.rpc(
        "adjust_leaderboard_score",
        {
            target_player_id: player.id,
            points_delta: pointsDelta
        }
    );
    if (error) throw error;

    if (!Array.isArray(data) || data.length !== 1) {
        throw new Error("The player was not found on the shared leaderboard.");
    }

    const [updatedPlayer] = normalizeRemotePlayers(data);
    replacePlayer(updatedPlayer);
    setLeaderboardStatus("Shared leaderboard updated.");
    return updatedPlayer;
}

window.awardLeaderboardVideoPoints = async name => {
    try {
        await requireSharedLeaderboard();
        const player = findLeaderboardMember(name);
        if (!player) return false;

        await adjustSharedScore(player, 10);
        return true;
    } catch (error) {
        showLeaderboardSaveError(error);
        return false;
    }
};

window.removeLeaderboardVideoPoints = async name => {
    try {
        await requireSharedLeaderboard();
        const player = findLeaderboardMember(name);
        if (!player) return null;

        const pointsDeducted = Math.min(10, player.score);
        if (pointsDeducted === 0) return 0;
        await adjustSharedScore(player, -pointsDeducted);
        return pointsDeducted;
    } catch (error) {
        showLeaderboardSaveError(error);
        return null;
    }
};

function render() {
    const container = document.getElementById("players");
    const searchInput = document.getElementById("search");
    if (!container || !searchInput) return;

    const search = searchInput.value.trim().toLocaleLowerCase();
    const sorted = [...players].sort((a, b) => b.score - a.score);
    const filtered = sorted
        .map((player, index) => ({player, index}))
        .filter(({player}) =>
            player.name.toLocaleLowerCase().includes(search)
        );

    container.replaceChildren();

    if (filtered.length === 0) {
        const emptyState = document.createElement("p");
        emptyState.className = "empty-state";
        emptyState.textContent =
            "No players found. Try another name or add a player.";
        container.append(emptyState);
        return;
    }

    for (const {player, index} of filtered) {
        const row = document.createElement("div");
        row.className = "player";

        const rank = document.createElement("span");
        rank.className = "rank";
        if (index === 0) rank.classList.add("gold");
        if (index === 1) rank.classList.add("silver");
        if (index === 2) rank.classList.add("bronze");
        rank.textContent = `#${index + 1}`;

        const name = document.createElement("span");
        name.className = "name";
        name.textContent = player.name;

        const score = document.createElement("span");
        score.className = "score";
        score.textContent = player.score.toLocaleString();

        const actions = document.createElement("div");
        actions.className = "actions";
        actions.append(
            createActionButton("✎", `Edit name for ${player.name}`, () =>
                editPlayerName(player.id)
            ),
            createActionButton("+", `Add 10 points to ${player.name}`, () =>
                changeScore(player.id, 10)
            ),
            createActionButton("−", `Subtract 10 points from ${player.name}`, () =>
                changeScore(player.id, -10)
            ),
            createActionButton("×", `Remove ${player.name}`, () =>
                removePlayer(player.id),
                "remove"
            )
        );
        actions.hidden = !leaderboardEditingUnlocked;

        row.append(rank, name, score, actions);
        container.append(row);
    }
}

function createActionButton(label, accessibleName, onClick, className = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-label", accessibleName);
    if (className) button.classList.add(className);
    button.addEventListener("click", onClick);
    return button;
}

async function addPlayer() {
    if (!requireLeaderboardEditingUnlocked()) return;

    try {
        await requireSharedLeaderboard();
    } catch (error) {
        showLeaderboardSaveError(error);
        return;
    }

    const input = document.getElementById("newName");
    if (!input) return;

    const name = input.value.trim();
    if (!name) {
        input.focus();
        return;
    }

    const newPlayer = {
        id: createPlayerId(),
        name,
        score: 0
    };

    try {
        const {data, error} = await leaderboardClient
            .from(LEADERBOARD_TABLE)
            .insert(newPlayer)
            .select("id, name, score")
            .single();
        if (error) throw error;

        players.push(normalizeRemotePlayers([data])[0]);
        input.value = "";
        saveLocalPlayers();
        render();
        setLeaderboardStatus("Player added to the shared leaderboard.");
    } catch (error) {
        showLeaderboardSaveError(error);
    }
}

async function editPlayerName(id) {
    if (!requireLeaderboardEditingUnlocked()) return;

    try {
        await requireSharedLeaderboard();
    } catch (error) {
        showLeaderboardSaveError(error);
        return;
    }

    const player = players.find(item => item.id === id);
    if (!player) return;

    const updatedName = prompt("Edit member name:", player.name)?.trim();
    if (!updatedName || updatedName === player.name) return;

    const nameAlreadyUsed = players.some(item =>
        item.id !== id &&
        item.name.trim().toLocaleLowerCase() ===
            updatedName.toLocaleLowerCase()
    );
    if (nameAlreadyUsed) {
        alert("Each leaderboard member must have a unique name.");
        return;
    }

    try {
        const {data, error} = await leaderboardClient
            .from(LEADERBOARD_TABLE)
            .update({name: updatedName})
            .eq("id", id)
            .select("id, name, score")
            .single();
        if (error) throw error;

        replacePlayer(normalizeRemotePlayers([data])[0]);
        setLeaderboardStatus("Player name updated on the shared leaderboard.");
    } catch (error) {
        showLeaderboardSaveError(error);
    }
}

async function changeScore(id, amount) {
    if (!requireLeaderboardEditingUnlocked()) return;

    try {
        await requireSharedLeaderboard();
    } catch (error) {
        showLeaderboardSaveError(error);
        return;
    }

    const player = players.find(item => item.id === id);
    if (!player) return;

    try {
        await adjustSharedScore(player, amount);
    } catch (error) {
        showLeaderboardSaveError(error);
    }
}

async function removePlayer(id) {
    if (!requireLeaderboardEditingUnlocked()) return;

    try {
        await requireSharedLeaderboard();
        const {error} = await leaderboardClient
            .from(LEADERBOARD_TABLE)
            .delete()
            .eq("id", id);
        if (error) throw error;

        players = players.filter(player => player.id !== id);
        saveLocalPlayers();
        render();
        setLeaderboardStatus("Player removed from the shared leaderboard.");
    } catch (error) {
        showLeaderboardSaveError(error);
    }
}

async function resetScores() {
    if (!requireLeaderboardEditingUnlocked()) return;
    if (!confirm("Reset all player scores?")) return;

    try {
        await requireSharedLeaderboard();
        const {data, error} = await leaderboardClient
            .from(LEADERBOARD_TABLE)
            .update({score: 0})
            .gte("score", 0)
            .select("id, name, score");
        if (error) throw error;

        players = normalizeRemotePlayers(data);
        saveLocalPlayers();
        render();
        setLeaderboardStatus("All shared leaderboard scores were reset.");
    } catch (error) {
        showLeaderboardSaveError(error);
    }
}

function initializeHomeSlideshow() {
    const track = document.getElementById("home-slideshow-track");
    if (!track) return;

    const slides = [...track.querySelectorAll(".home-slide")];
    const dots = [...document.querySelectorAll(".home-slideshow-dots button")];
    const controls = document.querySelectorAll(
        ".home-slideshow-control[data-slide-direction]"
    );
    if (slides.length === 0) return;

    function goToSlide(index) {
        const nextIndex = (index + slides.length) % slides.length;
        track.scrollTo({
            left: nextIndex * track.clientWidth,
            behavior: "smooth"
        });
    }

    function updateActiveDot() {
        const activeIndex = Math.round(track.scrollLeft / track.clientWidth);
        dots.forEach((dot, index) => {
            if (index === activeIndex) {
                dot.setAttribute("aria-current", "true");
            } else {
                dot.removeAttribute("aria-current");
            }
        });
    }

    controls.forEach(control => {
        control.addEventListener("click", () => {
            const direction = Number(control.dataset.slideDirection);
            const currentIndex = Math.round(
                track.scrollLeft / track.clientWidth
            );
            goToSlide(currentIndex + direction);
        });
    });

    dots.forEach(dot => {
        dot.addEventListener("click", () => {
            goToSlide(Number(dot.dataset.slideIndex));
        });
    });

    track.addEventListener("scroll", updateActiveDot, {passive: true});
    window.addEventListener("resize", updateActiveDot);
}

initializeHomeSlideshow();
initializeLeaderboardGate();
render();
leaderboardReady = initializeLeaderboard();
