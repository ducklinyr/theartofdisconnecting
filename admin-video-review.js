const VIDEO_TABLE = "workout_videos";
const VIDEO_BUCKET = "member-videos";
const SIGNED_URL_LIFETIME_SECONDS = 3600;
const MEMBER_SECTIONS = Array.from(
    {length: 60},
    (_, index) => String(index + 1)
);

const elements = {
    form: document.getElementById("adminGateForm"),
    email: document.getElementById("adminGateEmail"),
    password: document.getElementById("adminGatePassword"),
    passwordToggle: document.getElementById("passwordVisibilityToggle"),
    signInButton: document.getElementById("adminSignInButton"),
    lockButton: document.getElementById("adminLockButton"),
    message: document.getElementById("adminGateMessage"),
    galleriesContainer: document.getElementById("adminVideoGalleries"),
    galleries: new Map()
};

const videoClient = window.oakTreeSupabaseClient;
let isVideoAdmin = false;
let realtimeChannel = null;
let refreshTimer = null;
let refreshSequence = 0;

for (const section of MEMBER_SECTIONS) {
    const sectionElement = document.createElement("section");
    sectionElement.className = "gallery-section";

    const heading = document.createElement("div");
    heading.className = "section-heading";
    const title = document.createElement("h2");
    title.textContent = `Member Videos ${section}`;
    heading.append(title);

    const gallery = document.createElement("div");
    gallery.className = "video-grid";
    gallery.dataset.memberGallery = section;
    gallery.textContent = "No videos uploaded yet.";

    sectionElement.append(heading, gallery);
    elements.galleriesContainer.append(sectionElement);
    elements.galleries.set(section, gallery);
}

function setMessage(message, state = "") {
    elements.message.textContent = message;
    elements.message.dataset.state = state;
}

function formatVideoError(error) {
    const details = error?.message || String(error);
    if (/PGRST202|PGRST205|42P01|bucket not found/i.test(details)) {
        return "Private video storage is not set up. Run video-storage-setup.sql in the Supabase SQL Editor.";
    }

    return details;
}

function clearGalleries() {
    for (const gallery of elements.galleries.values()) {
        gallery.replaceChildren();
        gallery.textContent = "No videos uploaded yet.";
    }
}

function setAdminInterfaceEnabled(enabled) {
    isVideoAdmin = enabled;
    elements.email.disabled = enabled;
    elements.password.disabled = enabled;
    elements.password.value = "";
    elements.signInButton.hidden = enabled;
    elements.lockButton.hidden = !enabled;
    elements.galleriesContainer.hidden = !enabled;

    if (!enabled) {
        refreshSequence++;
        clearGalleries();
        if (realtimeChannel) {
            void videoClient.removeChannel(realtimeChannel);
            realtimeChannel = null;
        }
        window.clearTimeout(refreshTimer);
    }
}

async function isAuthorizedVideoAdmin() {
    const {data, error} = await videoClient.rpc("is_video_admin");
    if (error) throw error;
    return data === true;
}

function createVideoCard(video, signedUrl, signedUrlError) {
    const card = document.createElement("article");
    card.className = "video-card";

    if (signedUrl) {
        const player = document.createElement("video");
        player.controls = true;
        player.preload = "metadata";
        player.playsInline = true;
        player.src = signedUrl;
        card.append(player);
    } else {
        const unavailable = document.createElement("p");
        unavailable.textContent =
            `Video preview unavailable: ${formatVideoError(signedUrlError)}`;
        card.append(unavailable);
    }

    const title = document.createElement("h3");
    title.textContent = video.title;
    const member = document.createElement("p");
    member.textContent =
        `Uploaded by ${video.member_name} · Member Videos ${video.member_section}`;
    card.append(title, member);

    if (video.description) {
        const description = document.createElement("p");
        description.textContent = video.description;
        card.append(description);
    }

    const uploadedAt = document.createElement("p");
    uploadedAt.className = "muted small";
    uploadedAt.textContent =
        `Uploaded ${new Date(video.created_at).toLocaleString()}`;
    card.append(uploadedAt);

    const removeButton = document.createElement("button");
    removeButton.className = "video-delete-button";
    removeButton.type = "button";
    removeButton.textContent = "Remove";
    removeButton.setAttribute(
        "aria-label",
        `Remove video: ${video.title}`
    );
    removeButton.addEventListener("click", () =>
        removeVideo(video, removeButton)
    );
    card.append(removeButton);

    return card;
}

function renderVideos(videos) {
    clearGalleries();

    for (const section of MEMBER_SECTIONS) {
        const gallery = elements.galleries.get(section);
        const sectionVideos = videos.filter(
            ({video}) => String(video.member_section) === section
        );

        if (sectionVideos.length === 0) continue;

        gallery.replaceChildren();
        for (const {video, signedUrl, error} of sectionVideos) {
            gallery.append(createVideoCard(video, signedUrl, error));
        }
    }
}

async function refreshVideos() {
    if (!isVideoAdmin) return;

    const sequence = ++refreshSequence;
    const {data, error} = await videoClient
        .from(VIDEO_TABLE)
        .select(
            "id, title, description, member_name, member_section, storage_path, created_at"
        )
        .order("created_at", {ascending: false});
    if (error) throw error;

    const videos = await Promise.all(data.map(async video => {
        const {data: signedData, error: signedUrlError} =
            await videoClient.storage
                .from(VIDEO_BUCKET)
                .createSignedUrl(
                    video.storage_path,
                    SIGNED_URL_LIFETIME_SECONDS
                );

        return {
            video,
            signedUrl: signedData?.signedUrl || "",
            error: signedUrlError
        };
    }));

    if (sequence !== refreshSequence || !isVideoAdmin) return;
    renderVideos(videos);

    const failedPreviews = videos.filter(video => video.error).length;
    if (failedPreviews > 0) {
        setMessage(
            `${failedPreviews} video preview(s) could not be opened. ${formatVideoError(videos.find(video => video.error).error)}`,
            "error"
        );
    }
}

async function removeVideo(video, removeButton) {
    if (!confirm(`Permanently remove "${video.title}"?`)) return;

    removeButton.disabled = true;
    try {
        const {error: recordError} = await videoClient
            .from(VIDEO_TABLE)
            .delete()
            .eq("id", video.id);
        if (recordError) throw recordError;

        const {error: storageError} = await videoClient.storage
            .from(VIDEO_BUCKET)
            .remove([video.storage_path]);
        if (storageError) {
            console.error(
                "Could not remove the private video file:",
                storageError
            );
        }

        const pointsDeducted =
            await window.removeLeaderboardVideoPoints(video.member_name);
        try {
            await refreshVideos();
        } catch (error) {
            console.error("Could not refresh the video gallery:", error);
        }

        if (storageError) {
            setMessage(
                `"${video.title}" was removed from the list, but its stored file could not be deleted: ${formatVideoError(storageError)}`,
                "error"
            );
        } else {
            setMessage(
                pointsDeducted === null
                    ? `"${video.title}" was removed, but leaderboard points could not be updated.`
                    : `"${video.title}" was removed.`,
                pointsDeducted === null ? "error" : "success"
            );
        }
    } catch (error) {
        console.error("Could not remove the shared video:", error);
        setMessage(`Could not remove video: ${formatVideoError(error)}`, "error");
        removeButton.disabled = false;
    }
}

function subscribeToVideoChanges() {
    if (realtimeChannel) {
        void videoClient.removeChannel(realtimeChannel);
    }

    realtimeChannel = videoClient
        .channel("admin-workout-videos")
        .on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: VIDEO_TABLE
            },
            () => {
                window.clearTimeout(refreshTimer);
                refreshTimer = window.setTimeout(() => {
                    refreshVideos().catch(error => {
                        console.error(
                            "Could not refresh shared videos:",
                            error
                        );
                        setMessage(
                            `Could not refresh shared videos: ${formatVideoError(error)}`,
                            "error"
                        );
                    });
                }, 250);
            }
        )
        .subscribe(status => {
            if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                setMessage(
                    "Live video updates are unavailable. Reload this page to check for new uploads.",
                    "error"
                );
            }
        });
}

elements.passwordToggle.addEventListener("click", () => {
    const shouldShowPassword = elements.password.type === "password";
    elements.password.type = shouldShowPassword ? "text" : "password";
    elements.passwordToggle.textContent = shouldShowPassword
        ? "Hide password" : "Show password";
    elements.passwordToggle.setAttribute(
        "aria-pressed",
        String(shouldShowPassword)
    );
});

elements.form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!videoClient) {
        setMessage(
            "Supabase is unavailable. Check your internet connection.",
            "error"
        );
        return;
    }

    elements.signInButton.disabled = true;
    setMessage("Signing in...");
    let signedIn = false;
    let authorized = false;
    try {
        const {error} = await videoClient.auth.signInWithPassword({
            email: elements.email.value.trim(),
            password: elements.password.value
        });
        if (error) throw error;
        signedIn = true;

        authorized = await isAuthorizedVideoAdmin();
        if (!authorized) {
            const {error: signOutError} = await videoClient.auth.signOut();
            if (signOutError) {
                console.error("Could not sign out an unauthorized account:",
                    signOutError);
                setMessage(
                    "This account is not authorized, and sign-out failed.",
                    "error"
                );
            } else {
                setMessage(
                    "This account is not on the video-admin allowlist.",
                    "error"
                );
            }
            return;
        }
    } catch (error) {
        console.error("Could not sign in to video review:", error);
        if (signedIn) {
            const {error: signOutError} = await videoClient.auth.signOut();
            if (signOutError) {
                console.error(
                    "Could not sign out after an authorization error:",
                    signOutError
                );
            }
        }
        setMessage(`Could not sign in: ${formatVideoError(error)}`, "error");
    } finally {
        elements.signInButton.disabled = false;
    }

    if (!signedIn || !authorized) return;

    setAdminInterfaceEnabled(true);
    subscribeToVideoChanges();
    try {
        await refreshVideos();
        setMessage("Signed in. New uploads will appear automatically.");
    } catch (error) {
        console.error("Could not load shared videos:", error);
        setMessage(
            `Signed in, but could not load videos: ${formatVideoError(error)}`,
            "error"
        );
    }
});

elements.lockButton.addEventListener("click", async () => {
    setAdminInterfaceEnabled(false);
    const {error} = await videoClient.auth.signOut();
    if (error) {
        console.error("Could not sign out of video review:", error);
        setMessage(
            `Videos are hidden, but sign-out failed: ${formatVideoError(error)}`,
            "error"
        );
        return;
    }

    setMessage("Signed out. Video access is locked.");
});

async function restoreAdminSession() {
    if (!videoClient) {
        elements.signInButton.disabled = true;
        setMessage(
            "Supabase is unavailable. Check your internet connection.",
            "error"
        );
        return;
    }

    const {data, error} = await videoClient.auth.getSession();
    if (error) {
        setMessage(`Could not check sign-in status: ${formatVideoError(error)}`, "error");
        return;
    }
    if (!data.session) return;

    let authorized;
    try {
        authorized = await isAuthorizedVideoAdmin();
    } catch (error) {
        console.error("Could not verify the video-admin session:", error);
        const {error: signOutError} = await videoClient.auth.signOut();
        setAdminInterfaceEnabled(false);
        setMessage(
            signOutError
                ? `Could not verify access or sign out: ${formatVideoError(signOutError)}`
                : `Could not verify admin access: ${formatVideoError(error)}`,
            "error"
        );
        return;
    }

    if (!authorized) {
        const {error: signOutError} = await videoClient.auth.signOut();
        setMessage(
            signOutError
                ? `This account is not authorized, and sign-out failed: ${formatVideoError(signOutError)}`
                : "This account is not on the video-admin allowlist.",
            "error"
        );
        return;
    }

    setAdminInterfaceEnabled(true);
    subscribeToVideoChanges();
    try {
        await refreshVideos();
        setMessage("Signed in. New uploads will appear automatically.");
    } catch (error) {
        console.error("Could not load shared videos:", error);
        setMessage(
            `Could not load shared videos: ${formatVideoError(error)}`,
            "error"
        );
    }
}

restoreAdminSession();
