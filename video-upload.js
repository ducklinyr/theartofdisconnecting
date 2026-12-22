const VIDEO_TABLE = "workout_videos";
const VIDEO_BUCKET = "member-videos";
const MAX_FILE_SIZE = 1024 * 1024 * 1024;
const MAX_VIDEO_DURATION_SECONDS = 60;
const DAILY_DESCRIPTION_TABLE = "daily_workout_description";
const MEMBER_SECTIONS = Array.from(
    {length: 60},
    (_, index) => String(index + 1)
);
const ALLOWED_VIDEO_TYPES = new Set([
    "video/mp4",
    "video/quicktime",
    "video/webm"
]);

const elements = {
    uploadForm: document.getElementById("uploadForm"),
    title: document.getElementById("videoTitle"),
    description: document.getElementById("videoDescription"),
    memberName: document.getElementById("memberName"),
    memberSection: document.getElementById("memberSection"),
    file: document.getElementById("videoFile"),
    dropzone: document.getElementById("videoDropzone"),
    chooseFile: document.getElementById("chooseVideoBtn"),
    clearFile: document.getElementById("clearVideoBtn"),
    fileName: document.getElementById("selectedVideoName"),
    preview: document.getElementById("preview"),
    submit: document.getElementById("submitBtn"),
    uploadMessage: document.getElementById("uploadMessage"),
    dailyDescriptionGateForm: document.getElementById(
        "dailyDescriptionGateForm"
    ),
    dailyDescriptionPassword: document.getElementById(
        "dailyDescriptionPassword"
    ),
    dailyDescriptionPasswordToggle: document.getElementById(
        "dailyDescriptionPasswordToggle"
    ),
    unlockDailyDescription: document.getElementById(
        "unlockDailyDescription"
    ),
    lockDailyDescription: document.getElementById("lockDailyDescription"),
    dailyDescription: document.getElementById("dailyDescription"),
    saveDailyDescription: document.getElementById("saveDailyDescription"),
    dailyDescriptionMessage: document.getElementById(
        "dailyDescriptionMessage"
    )
};

for (const section of MEMBER_SECTIONS) {
    const option = document.createElement("option");
    option.value = section;
    option.textContent = `Member Videos ${section}`;
    elements.memberSection.append(option);
}

let selectedFile = null;
let selectedVideoDurationChecked = false;
let previewUrl = null;
let dailyDescriptionSaveTimer = null;
let lastSavedDescription = "";

function showUploadMessage(message, type = "") {
    elements.uploadMessage.textContent = message;
    elements.uploadMessage.dataset.state = type;
}

function showDailyDescriptionMessage(message, state = "") {
    elements.dailyDescriptionMessage.textContent = message;
    elements.dailyDescriptionMessage.dataset.state = state;
}

const dailyDescriptionClient = window.oakTreeSupabaseClient;

async function loadDailyDescription() {
    if (!dailyDescriptionClient) {
        showDailyDescriptionMessage(
            "Could not connect to shared descriptions. Check your internet connection.",
            "error"
        );
        return;
    }

    try {
        const {data, error} = await dailyDescriptionClient
            .from(DAILY_DESCRIPTION_TABLE)
            .select("description")
            .eq("id", true)
            .single();

        if (error) {
            throw error;
        }

        elements.dailyDescription.value = data.description;
        lastSavedDescription = data.description;
        showDailyDescriptionMessage(
            "This description is shared across devices. Enter the admin password to edit it."
        );
    } catch (error) {
        console.error("Could not load the shared daily description:", error);
        showDailyDescriptionMessage(
            "Could not load the shared description. Please try again later.",
            "error"
        );
    }
}

async function saveDailyDescription() {
    if (!dailyDescriptionClient) {
        showDailyDescriptionMessage(
            "Could not connect to shared descriptions. Check your internet connection.",
            "error"
        );
        return;
    }

    const description = elements.dailyDescription.value;

    try {
        const {error} = await dailyDescriptionClient
            .from(DAILY_DESCRIPTION_TABLE)
            .upsert(
                {
                    id: true,
                    description,
                    updated_at: new Date().toISOString()
                },
                {onConflict: "id"}
            );

        if (error) {
            throw error;
        }

        lastSavedDescription = description;
        showDailyDescriptionMessage(
            "Description saved and shared with everyone.",
            "success"
        );
        elements.saveDailyDescription.textContent = "Saved";
        window.setTimeout(() => {
            elements.saveDailyDescription.textContent = "Save description";
        }, 1200);
    } catch (error) {
        console.error("Could not save the shared daily description:", error);
        showDailyDescriptionMessage(
            "Could not save the shared description. Please try again.",
            "error"
        );
        return false;
    }

    return true;
}

function applyRemoteDailyDescription(description) {
    if (document.activeElement === elements.dailyDescription &&
        elements.dailyDescription.value !== lastSavedDescription) {
        showDailyDescriptionMessage(
            "Another visitor updated the description. Your current edit is not saved yet."
        );
        return;
    }

    elements.dailyDescription.value = description;
    lastSavedDescription = description;
    showDailyDescriptionMessage("Description updated from another visitor.");
}

elements.dailyDescriptionPasswordToggle.addEventListener("click", () => {
    const shouldShowPassword =
        elements.dailyDescriptionPassword.type === "password";
    elements.dailyDescriptionPassword.type = shouldShowPassword
        ? "text"
        : "password";
    elements.dailyDescriptionPasswordToggle.textContent = shouldShowPassword
        ? "Hide password"
        : "Show password";
    elements.dailyDescriptionPasswordToggle.setAttribute(
        "aria-pressed",
        String(shouldShowPassword)
    );
});

elements.dailyDescriptionGateForm.addEventListener("submit", (event) => {
    event.preventDefault();

    if (elements.dailyDescriptionPassword.value !==
        ADMIN_PASSWORD) {
        showDailyDescriptionMessage("Incorrect password.", "error");
        elements.dailyDescriptionPassword.select();
        return;
    }

    elements.dailyDescriptionPassword.value = "";
    elements.dailyDescriptionPassword.disabled = true;
    elements.dailyDescription.readOnly = false;
    elements.unlockDailyDescription.hidden = true;
    elements.lockDailyDescription.hidden = false;
    elements.saveDailyDescription.hidden = false;
    showDailyDescriptionMessage(
        "Editing unlocked. This page-only password check is not secure.",
        "success"
    );
    elements.dailyDescription.focus();
});

elements.lockDailyDescription.addEventListener("click", async () => {
    window.clearTimeout(dailyDescriptionSaveTimer);
    if (elements.dailyDescription.value !== lastSavedDescription &&
        !await saveDailyDescription()) {
        return;
    }

    elements.dailyDescription.readOnly = true;
    elements.dailyDescriptionPassword.disabled = false;
    elements.unlockDailyDescription.hidden = false;
    elements.lockDailyDescription.hidden = true;
    elements.saveDailyDescription.hidden = true;
    showDailyDescriptionMessage("Editor locked.");
});

elements.saveDailyDescription.addEventListener("click", () => {
    window.clearTimeout(dailyDescriptionSaveTimer);
    saveDailyDescription();
});

elements.dailyDescription.addEventListener("input", () => {
    showDailyDescriptionMessage("Saving shared description...");
    window.clearTimeout(dailyDescriptionSaveTimer);
    dailyDescriptionSaveTimer = window.setTimeout(saveDailyDescription, 500);
});

elements.dailyDescription.addEventListener("blur", () => {
    window.clearTimeout(dailyDescriptionSaveTimer);
    if (!elements.dailyDescription.readOnly &&
        elements.dailyDescription.value !== lastSavedDescription) {
        saveDailyDescription();
    }
});

if (dailyDescriptionClient) {
    dailyDescriptionClient
        .channel("daily-workout-description")
        .on(
            "postgres_changes",
            {
                event: "UPDATE",
                schema: "public",
                table: DAILY_DESCRIPTION_TABLE,
                filter: "id=eq.true"
            },
            (payload) => {
                applyRemoteDailyDescription(payload.new.description);
            }
        )
        .subscribe((status) => {
            if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                console.error(
                    "Live daily description updates are unavailable:",
                    status
                );
            }
        });
}

loadDailyDescription();

showUploadMessage(
    "Videos are uploaded to private online storage for authorized admins."
);

function isValidVideo(file) {
    const typeIsAllowed = ALLOWED_VIDEO_TYPES.has(file.type);
    const extensionIsAllowed = /\.(mp4|mov|webm)$/i.test(file.name);
    return (typeIsAllowed || (!file.type && extensionIsAllowed)) &&
        file.size > 0 &&
        file.size <= MAX_FILE_SIZE;
}

function clearPreview() {
    elements.preview.onloadedmetadata = null;
    elements.preview.onerror = null;
    elements.preview.pause();
    elements.preview.removeAttribute("src");
    elements.preview.load();
    elements.preview.hidden = true;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    selectedVideoDurationChecked = false;
}

function clearSelectedVideo() {
    selectedFile = null;
    elements.file.value = "";
    elements.fileName.textContent = "No video selected";
    elements.clearFile.hidden = true;
    clearPreview();
}

function selectVideo(file) {
    clearPreview();
    showUploadMessage("");

    if (!file) {
        selectedFile = null;
        elements.fileName.textContent = "No video selected";
        elements.clearFile.hidden = true;
        return;
    }

    if (!isValidVideo(file)) {
        clearSelectedVideo();
        showUploadMessage(
            "Choose an MP4, MOV or WebM video no larger than 1 GB.",
            "error"
        );
        return;
    }

    selectedFile = file;
    elements.fileName.textContent =
        `${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB`;
    elements.clearFile.hidden = false;
    previewUrl = URL.createObjectURL(file);
    elements.preview.onloadedmetadata = () => {
        if (selectedFile !== file) return;

        const duration = elements.preview.duration;
        if (!Number.isFinite(duration) || duration <= 0) {
            clearSelectedVideo();
            showUploadMessage(
                "Could not read the video duration. Choose a playable MP4, MOV or WebM video.",
                "error"
            );
            return;
        }

        if (duration > MAX_VIDEO_DURATION_SECONDS) {
            clearSelectedVideo();
            showUploadMessage(
                "Choose a video no longer than 1 minute.",
                "error"
            );
            return;
        }

        selectedVideoDurationChecked = true;
        showUploadMessage("Video duration checked. Ready to upload.");
    };
    elements.preview.onerror = () => {
        if (selectedFile !== file) return;

        clearSelectedVideo();
        showUploadMessage(
            "Could not read the video. Choose a playable MP4, MOV or WebM video.",
            "error"
        );
    };
    elements.preview.src = previewUrl;
    elements.preview.hidden = false;
    showUploadMessage("Checking video duration...");
}

function getVideoFileDetails(file) {
    const extension = file.name.split(".").pop()?.toLowerCase();
    const contentTypes = {
        mp4: "video/mp4",
        mov: "video/quicktime",
        webm: "video/webm"
    };
    const contentType = ALLOWED_VIDEO_TYPES.has(file.type)
        ? file.type
        : contentTypes[extension];
    const fileExtension = Object.prototype.hasOwnProperty.call(
        contentTypes,
        extension
    )
        ? extension
        : Object.keys(contentTypes).find(
            key => contentTypes[key] === contentType
        );

    if (!contentType || !fileExtension) {
        throw new Error("The selected video format is not supported.");
    }

    return {contentType, extension: fileExtension};
}

async function uploadVideoToStorage(file, path, contentType) {
    const client = window.oakTreeSupabaseClient;
    if (!client || !window.oakTreeSupabaseUrl ||
        !window.oakTreeSupabasePublishableKey) {
        throw new Error("Online video storage is not configured.");
    }
    if (!window.tus?.Upload) {
        throw new Error(
            "Resumable upload support did not load. Refresh and try again."
        );
    }

    const {data, error} = await client.storage
        .from(VIDEO_BUCKET)
        .createSignedUploadUrl(path);
    if (error) throw error;
    if (!data?.token) {
        throw new Error("Could not create a secure upload URL.");
    }

    const projectRef = new URL(window.oakTreeSupabaseUrl)
        .hostname.split(".")[0];
    const endpoint =
        `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`;

    return new Promise((resolve, reject) => {
        const upload = new window.tus.Upload(file, {
            endpoint,
            headers: {
                apikey: window.oakTreeSupabasePublishableKey,
                "x-signature": data.token
            },
            metadata: {
                bucketName: VIDEO_BUCKET,
                objectName: path,
                contentType,
                cacheControl: "3600"
            },
            chunkSize: 6 * 1024 * 1024,
            retryDelays: [0, 3000, 5000, 10000, 20000],
            uploadDataDuringCreation: true,
            removeFingerprintOnSuccess: true,
            onError: reject,
            onProgress: (bytesUploaded, bytesTotal) => {
                const percent = Math.floor(bytesUploaded / bytesTotal * 100);
                showUploadMessage(`Uploading video: ${percent}%`);
            },
            onSuccess: resolve
        });

        upload.start();
    });
}

elements.file.addEventListener("change", () => {
    selectVideo(elements.file.files[0]);
});

elements.clearFile.addEventListener("click", clearSelectedVideo);

elements.chooseFile.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        elements.file.click();
    }
});

elements.dropzone.addEventListener("dragover", event => {
    event.preventDefault();
    elements.dropzone.classList.add("is-dragging");
});

elements.dropzone.addEventListener("dragleave", event => {
    if (!elements.dropzone.contains(event.relatedTarget)) {
        elements.dropzone.classList.remove("is-dragging");
    }
});

elements.dropzone.addEventListener("drop", event => {
    event.preventDefault();
    elements.dropzone.classList.remove("is-dragging");
    selectVideo(event.dataTransfer.files[0]);
});

elements.uploadForm.addEventListener("submit", async event => {
    event.preventDefault();
    const title = elements.title.value.trim();
    const description = elements.description.value.trim();
    const enteredMemberName = elements.memberName.value.trim();
    let memberName;
    try {
        memberName = await window.findLeaderboardMemberName(
            enteredMemberName
        );
    } catch (error) {
        showUploadMessage(
            "Could not load the shared leaderboard. Please try again later.",
            "error"
        );
        return;
    }
    const memberSection = elements.memberSection.value;

    if (!title) {
        elements.title.focus();
        showUploadMessage("Enter a title for your video.", "error");
        return;
    }
    if (!memberName) {
        elements.memberName.focus();
        showUploadMessage(
            "Enter a member name that matches a name on the leaderboard.",
            "error"
        );
        return;
    }
    if (!MEMBER_SECTIONS.includes(memberSection)) {
        elements.memberSection.focus();
        showUploadMessage("Choose a member video section.", "error");
        return;
    }
    if (!selectedFile || !isValidVideo(selectedFile)) {
        showUploadMessage(
            "Choose an MP4, MOV or WebM video no larger than 1 GB.",
            "error"
        );
        return;
    }
    if (!selectedVideoDurationChecked) {
        showUploadMessage(
            "Wait for the video duration check to finish.",
            "error"
        );
        return;
    }

    elements.submit.disabled = true;
    elements.submit.textContent = "Uploading video...";
    showUploadMessage("Preparing a secure online upload...");

    const id = crypto.randomUUID();
    const {contentType, extension} = getVideoFileDetails(selectedFile);
    const storagePath = `uploads/${id}.${extension}`;
    let fileUploaded = false;
    try {
        await uploadVideoToStorage(selectedFile, storagePath, contentType);
        fileUploaded = true;

        const {error} = await window.oakTreeSupabaseClient
            .from(VIDEO_TABLE)
            .insert({
                id,
                title,
                description,
                member_name: memberName,
                member_section: Number(memberSection),
                storage_path: storagePath
            });
        if (error) throw error;
    } catch (error) {
        console.error("Could not save the shared video:", error);
        const details = error.message || String(error);
        const setupMissing =
            /bucket not found|workout_videos|pgrst205|42p01/i.test(details);
        const sizeLimitExceeded =
            /413|too large|maximum.*size|exceed.*(size|limit)/i.test(details);
        showUploadMessage(
            fileUploaded
                ? `The video uploaded, but its details could not be registered. Contact an admin with upload ID ${id}.`
                : setupMissing
                    ? "Online video storage is not set up. Run video-storage-setup.sql in the Supabase SQL Editor."
                    : sizeLimitExceeded
                        ? "This file exceeds the Supabase storage limit. The project plan and bucket must both support uploads up to 1 GB."
                    : `Could not upload the video: ${details}`,
            "error"
        );
        elements.submit.disabled = false;
        elements.submit.textContent = "Submit video";
        return;
    }

    const pointsAwarded =
        await window.awardLeaderboardVideoPoints(memberName);
    elements.uploadForm.reset();
    clearSelectedVideo();

    elements.submit.disabled = false;
    elements.submit.textContent = "Submit video";
    showUploadMessage(
        pointsAwarded
            ? `Video uploaded to private online storage in Member Videos ${memberSection}. ${memberName} earned 10 shared leaderboard points.`
            : `Video uploaded to private online storage in Member Videos ${memberSection}, but shared leaderboard points could not be saved.`,
        pointsAwarded ? "success" : "error"
    );
});
