
import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import "./App.css";

const SERVER_URL = import.meta.env.VITE_SERVER_URL || `${window.location.protocol}//${window.location.hostname}:3000`;
const socket = io(SERVER_URL, { autoConnect: false });
const API = SERVER_URL;

const pages = [
  { id: "home", label: "Home", icon: "⌂" },
  { id: "watch", label: "Watch", icon: "▶" },
  { id: "playlist", label: "Playlist", icon: "♫" },
  { id: "rooms", label: "Room", icon: "▦" },
  { id: "friends", label: "Friends", icon: "♧" },
  { id: "settings", label: "Settings", icon: "⚙" }
];

function getTabUserId() {
  let id = sessionStorage.getItem("wolfixe-tab-user-id");
  if (!id) {
    id = `user-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem("wolfixe-tab-user-id", id);
  }
  return id;
}

function getVideoUrl(url) {
  if (!url) return "";
  return /^https?:\/\//i.test(url) ? url : `${SERVER_URL}${url}`;
}

export default function App() {
  const [page, setPage] = useState("home");
  const [authUser, setAuthUser] = useState(null);
  const [guestInvite, setGuestInvite] = useState(() => new URLSearchParams(window.location.search).get("invite") || "");
  const [guestName, setGuestName] = useState("");
  const [friends, setFriends] = useState([]);
  const [friendRequests, setFriendRequests] = useState([]);
  const [friendSearch, setFriendSearch] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [selectedFriend, setSelectedFriend] = useState(null);
  const [dmMessages, setDmMessages] = useState([]);
  const [dmInput, setDmInput] = useState("");
  const selectedFriendRef = useRef(null);
  selectedFriendRef.current = selectedFriend;

  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState("login");
  const [authUsername, setAuthUsername] = useState(localStorage.getItem("wolfixe-saved-username") || "");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");

  const [displayNameDraft, setDisplayNameDraft] = useState("");
  const [usernameDraft, setUsernameDraft] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);

  const [feedback, setFeedback] = useState({});
  const [avatarEditor, setAvatarEditor] = useState("");
  const [avatarZoom, setAvatarZoom] = useState(1);
  const [avatarRotation, setAvatarRotation] = useState(0);
  const [avatarBusy, setAvatarBusy] = useState(false);

  const [username, setUsername] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [myRoom, setMyRoom] = useState("");
  const [roomName, setRoomName] = useState("");
  const [roomNameDraft, setRoomNameDraft] = useState("");
  const [members, setMembers] = useState([]);
  const [myRole, setMyRole] = useState("guest");
  const [message, setMessage] = useState("Enter your username to begin.");
  const [connected, setConnected] = useState(false);

  const [videoUrl, setVideoUrl] = useState("");
  const [videoSrc, setVideoSrc] = useState("");
  const [volume, setVolume] = useState(1);
  const [playlist, setPlaylist] = useState([]);
  const [currentPlaylistIndex, setCurrentPlaylistIndex] = useState(-1);
  const [uploading, setUploading] = useState(false);
  const [uploadToken, setUploadToken] = useState("");

  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");

  const videoRef = useRef(null);
  const playlistRef = useRef([]);
  const roomRef = useRef("");
  const videoSrcRef = useRef("");
  const indexRef = useRef(-1);
  const volumeRef = useRef(1);
  const pendingRemoteState = useRef(null);
  const pendingLocalPlay = useRef(false);
  const applyingRemote = useRef(false);
  const remoteTimer = useRef(null);
  const userIdRef = useRef("");
  userIdRef.current = authUser?.id || "";

  playlistRef.current = playlist;
  roomRef.current = myRoom;
  videoSrcRef.current = videoSrc;
  indexRef.current = currentPlaylistIndex;
  volumeRef.current = volume;

  const canManage = myRole === "owner" || myRole === "admin";
  const isOwner = myRole === "owner";

  function showFeedback(key, type, text) {
    setFeedback((old) => ({ ...old, [key]: { type, text } }));
  }

  function clearFeedback(key) {
    setFeedback((old) => ({ ...old, [key]: null }));
  }

  function InlineFeedback({ name }) {
    const item = feedback[name];
    if (!item) return null;
    return (
      <div className={`inline-feedback ${item.type}`} role="status">
        {item.text}
      </div>
    );
  }

  function setList(list) {
    playlistRef.current = list;
    setPlaylist(list);
  }

  function setIndex(index) {
    indexRef.current = index;
    setCurrentPlaylistIndex(index);
  }

  function applyRemoteState(state) {
    const video = videoRef.current;
    if (!video || !state) return;

    applyingRemote.current = true;

    if (Math.abs((video.currentTime || 0) - state.currentTime) > 1) {
      try {
        video.currentTime = state.currentTime;
      } catch {}
    }

    if (state.paused) video.pause();
    else video.play().catch(() => setMessage("Press Play to allow video playback."));

    if (remoteTimer.current) clearTimeout(remoteTimer.current);
    remoteTimer.current = setTimeout(() => {
      applyingRemote.current = false;
    }, 900);
  }

  useEffect(() => {
    const token = localStorage.getItem("wolfixe-auth-token");
    if (!token) {
      setAuthLoading(false);
      return;
    }

    fetch(`${API}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then((response) => response.ok ? response.json() : Promise.reject())
      .then((result) => {
        setAuthUser(result.user);
        setUsername(result.user.username);
        setDisplayNameDraft(result.user.displayName || result.user.username);
        setUsernameDraft(result.user.username);
      })
      .catch(() => {
        localStorage.removeItem("wolfixe-auth-token");
      })
      .finally(() => setAuthLoading(false));
  }, []);

  async function submitAuth(event) {
    event.preventDefault();

    const name = authUsername.trim();
    if (!name || !authPassword) {
      return setAuthMessage("Enter your username and password.");
    }

    setAuthBusy(true);
    setAuthMessage("");

    try {
      const response = await fetch(`${API}/auth/${authMode === "signup" ? "register" : "login"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: name, password: authPassword })
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Authentication failed.");
      }

      localStorage.setItem("wolfixe-auth-token", result.token);
      localStorage.setItem("wolfixe-saved-username", result.user.username);

      setAuthUser(result.user);
      setUsername(result.user.username);
      setDisplayNameDraft(result.user.displayName || result.user.username);
      setUsernameDraft(result.user.username);
      setAuthPassword("");
      setAuthMessage("");
    } catch (error) {
      setAuthMessage(error.message || "Could not sign in.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    const token = localStorage.getItem("wolfixe-auth-token");

    try {
      await fetch(`${API}/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch {}

    socket.disconnect();
    localStorage.removeItem("wolfixe-auth-token");

    setAuthUser(null);
    setMyRoom("");
    roomRef.current = "";
    setMembers([]);
    setMyRole("guest");
    setList([]);
    setVideoSrc("");
    setIndex(-1);
    setChatMessages([]);
    setPage("home");
  }

  function updateAvatar(event) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) return;

    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      return showFeedback("avatar", "error", "Choose a PNG, JPG or WEBP image.");
    }

    if (file.size > 5 * 1024 * 1024) {
      return showFeedback("avatar", "error", "Profile photo must be 5 MB or smaller.");
    }

    const reader = new FileReader();

    reader.onload = () => {
      setAvatarEditor(String(reader.result || ""));
      setAvatarZoom(1);
      setAvatarRotation(0);
      clearFeedback("avatar");
    };

    reader.onerror = () => {
      showFeedback("avatar", "error", "Could not read this image. Try another one.");
    };

    reader.readAsDataURL(file);
  }

  async function saveEditedAvatar() {
    if (!avatarEditor || avatarBusy) return;

    setAvatarBusy(true);

    try {
      const image = new Image();
      image.src = avatarEditor;

      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("Could not process this photo."));
      });

      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 512;

      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Photo editor is unavailable.");

      const scale = Math.max(512 / image.width, 512 / image.height) * avatarZoom;
      const width = image.width * scale;
      const height = image.height * scale;

      ctx.translate(256, 256);
      ctx.rotate((avatarRotation * Math.PI) / 180);
      ctx.drawImage(image, -width / 2, -height / 2, width, height);

      const avatarData = canvas.toDataURL("image/jpeg", 0.88);

      const response = await fetch(`${API}/auth/profile`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ avatarData })
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Photo update failed.");
      }

      setAuthUser(result.user);

      if (socket.connected) socket.emit("profile-update");

      setAvatarEditor("");
      showFeedback("avatar", "success", "Profile photo updated successfully!");
    } catch (error) {
      showFeedback("avatar", "error", error.message || "Photo update failed.");
    } finally {
      setAvatarBusy(false);
    }
  }

  async function saveProfile(event) {
    event.preventDefault();

    const displayName = displayNameDraft.trim();
    const newUsername = usernameDraft.trim();

    if (displayName.length < 2 || newUsername.length < 3) {
      return showFeedback("profile", "error", "Display name must have at least 2 characters and username at least 3.");
    }

    clearFeedback("profile");
    setProfileBusy(true);

    try {
      const response = await fetch(`${API}/auth/profile`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ displayName, username: newUsername })
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Could not save profile.");
      }

      setAuthUser(result.user);
      setUsername(result.user.username);
      setDisplayNameDraft(result.user.displayName || result.user.username);
      setUsernameDraft(result.user.username);
      localStorage.setItem("wolfixe-saved-username", result.user.username);

      if (socket.connected) socket.emit("profile-update");

      showFeedback("profile", "success", "Profile details saved successfully!");
    } catch (error) {
      showFeedback("profile", "error", error.message || "Could not save profile.");
    } finally {
      setProfileBusy(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();

    if (newPassword.length < 8) {
      return showFeedback("password", "error", "New password must contain at least 8 characters.");
    }

    clearFeedback("password");
    setProfileBusy(true);

    try {
      const response = await fetch(`${API}/auth/password`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          currentPassword,
          newPassword
        })
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Could not update password.");
      }

      setCurrentPassword("");
      setNewPassword("");
      showFeedback("password", "success", "Password updated successfully!");
    } catch (error) {
      showFeedback("password", "error", error.message || "Could not update password.");
    } finally {
      setProfileBusy(false);
    }
  }

  function copyProfileInvite() {
    const url = new URL(window.location.origin);
    url.searchParams.set("friend", authUser.username);

    navigator.clipboard.writeText(url.toString())
      .then(() => setMessage("Friend invite link copied!"))
      .catch(() => setMessage(`Copy this link: ${url.toString()}`));
  }

  useEffect(() => {
    if (!authUser) {
      socket.disconnect();
      setConnected(false);
      return;
    }

    socket.auth = authUser.isGuest
      ? { guestInvite: authUser.inviteToken, guestName: authUser.username }
      : { token: localStorage.getItem("wolfixe-auth-token") };

    const onConnect = () => {
      setConnected(true);

      if (authUser.isGuest && authUser.inviteToken) {
        socket.emit("join-room", { code: "" }, (result) => {
          if (!result?.success) {
            setMessage(result?.message || "Could not join invited room.");
          } else {
            const code = result.roomCode || authUser.inviteRoom || "";
            setMyRoom(code);
            roomRef.current = code;
            setPage("rooms");
          }
        });
      }
    };

    const onDisconnect = () => setConnected(false);

    const onRoomState = (state) => {
      setRoomName(state?.name || "");
      setRoomNameDraft(state?.name || "");

      const list = Array.isArray(state?.members) ? state.members : [];
      setMembers(list);

      const me = list.find((member) => member.id === socket.id);

      setMyRole(me?.role || (
        state?.members?.some((member) => member.username === authUser?.username && member.role === "owner")
          ? "owner"
          : "member"
      ));
    };

    const onPlaylist = (list) => {
      const safe = Array.isArray(list) ? list : [];
      setList(safe);

      const current = videoSrcRef.current;

      if (current) {
        const idx = safe.findIndex((item) => getVideoUrl(item.url) === current);
        if (idx >= 0) setIndex(idx);
      }
    };

    const onVideoState = (state) => {
      if (!state || typeof state.src !== "string") return;

      const full = getVideoUrl(state.src);

      pendingLocalPlay.current = false;
      pendingRemoteState.current = state;

      const idx = playlistRef.current.findIndex((item) => getVideoUrl(item.url) === full);
      setIndex(idx);

      if (videoSrcRef.current === full && videoRef.current?.readyState >= 1) {
        pendingRemoteState.current = null;
        applyRemoteState(state);
      } else {
        setVideoSrc(full);
      }
    };

    const onChat = (entry) => setChatMessages((old) => [...old.slice(-149), entry]);
    const onFriendRequest = () => { loadFriends(); };
    const onFriendAccepted = () => { loadFriends(); };

    const onDirectMessage = (entry) => {
      if (selectedFriendRef.current?.id === entry.from) {
        setDmMessages((old) => [...old, entry]);
      }
    };

    const onUploadToken = (token) => setUploadToken(token || "");

    const onRemoved = (reason) => {
      setMyRoom("");
      roomRef.current = "";
      setRoomCode("");
      setMembers([]);
      setMyRole("guest");
      setList([]);
      setVideoSrc("");
      setIndex(-1);
      setChatMessages([]);
      setMessage(reason || "You are no longer in this room.");
      setPage("home");
    };

    const onActionError = (text) => setMessage(text);

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("room-state", onRoomState);
    socket.on("playlist-state", onPlaylist);
    socket.on("video-state", onVideoState);
    socket.on("chat-message", onChat);
    socket.on("direct-message", onDirectMessage);
    socket.on("friend-request", onFriendRequest);
    socket.on("friend-accepted", onFriendAccepted);
    socket.on("room-upload-token", onUploadToken);
    socket.on("removed-from-room", onRemoved);
    socket.on("action-error", onActionError);

    socket.connect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("room-state", onRoomState);
      socket.off("playlist-state", onPlaylist);
      socket.off("video-state", onVideoState);
      socket.off("chat-message", onChat);
      socket.off("direct-message", onDirectMessage);
      socket.off("friend-request", onFriendRequest);
      socket.off("friend-accepted", onFriendAccepted);
      socket.off("room-upload-token", onUploadToken);
      socket.off("removed-from-room", onRemoved);
      socket.off("action-error", onActionError);

      socket.disconnect();

      if (remoteTimer.current) clearTimeout(remoteTimer.current);
    };
  }, [authUser?.id, authUser?.username]);

  function authHeaders() {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${localStorage.getItem("wolfixe-auth-token")}`
    };
  }

  async function loadFriends() {
    if (authUser?.isGuest) return;

    try {
      const r = await fetch(`${API}/api/friends`, { headers: authHeaders() });
      const d = await r.json();

      if (r.ok) {
        setFriends(d.friends || []);
        setFriendRequests(d.requests || []);
      }
    } catch {
      setMessage("Could not load friends.");
    }
  }

  async function searchFriends() {
    const query = friendSearch.trim();

    if (!query) {
      setSearchResults([]);
      return showFeedback("friendSearch", "error", "Enter a username to search.");
    }

    clearFeedback("friendSearch");

    try {
      const r = await fetch(`${API}/api/users/search?q=${encodeURIComponent(query)}`, {
        headers: authHeaders()
      });

      const d = await r.json();

      if (!r.ok) {
        throw new Error(d.message || "Friend search failed.");
      }

      setSearchResults(d.users || []);

      if (!d.users?.length) {
        showFeedback("friendSearch", "error", "No users found. Check the username and try again.");
      } else {
        showFeedback("friendSearch", "success", `Found ${d.users.length} user(s).`);
      }
    } catch (error) {
      setSearchResults([]);
      showFeedback("friendSearch", "error", error.message || "Friend search failed.");
    }
  }

  async function sendFriendRequest(user) {
    clearFeedback("friendSearch");

    try {
      const r = await fetch(`${API}/api/friends/request/${user.id}`, {
        method: "POST",
        headers: authHeaders()
      });

      const d = await r.json();

      if (!r.ok || d.success === false) {
        throw new Error(d.message || "Could not send friend request.");
      }

      showFeedback("friendSearch", "success", d.message || "Friend request sent!");
      await loadFriends();
    } catch (error) {
      showFeedback("friendSearch", "error", error.message || "Could not send friend request.");
    }
  }

  async function acceptFriend(user) {
    const r = await fetch(`${API}/api/friends/accept/${user.id}`, {
      method: "POST",
      headers: authHeaders()
    });

    const d = await r.json();

    if (r.ok) {
      await loadFriends();
      setMessage("You are now friends!");
    } else {
      setMessage(d.message || "Could not accept request.");
    }
  }

  async function openDirectMessage(user) {
    setSelectedFriend(user);

    const r = await fetch(`${API}/api/messages/${user.id}`, {
      headers: authHeaders()
    });

    const d = await r.json();
    setDmMessages(d.messages || []);
  }

  async function sendDirectMessage(event) {
    event.preventDefault();

    if (!selectedFriend || !dmInput.trim()) return;

    const r = await fetch(`${API}/api/messages/${selectedFriend.id}`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ message: dmInput.trim() })
    });

    const d = await r.json();

    if (r.ok) {
      setDmMessages((old) => [...old, d.message]);
      setDmInput("");
    } else {
      setMessage(d.message || "Message could not be sent.");
    }
  }

  function joinAsGuest(event) {
    event.preventDefault();

    const name = guestName.trim().slice(0, 24);

    if (!name) return setMessage("Enter a guest name.");

    setAuthUser({
      id: `guest-${Date.now()}`,
      username: name,
      avatarUrl: "",
      isGuest: true,
      inviteToken: guestInvite
    });

    setAuthLoading(false);
  }

  function createInviteLink() {
    socket.emit("create-room-invite", async (result) => {
      if (!result?.success) {
        return setMessage(result?.message || "Could not create invite.");
      }

      const url = result.inviteUrl.replace("http://localhost:5173", window.location.origin);

      try {
        await navigator.clipboard.writeText(url);
        setMessage("Guest invite link copied!");
      } catch {
        setMessage(`Copy this invite link: ${url}`);
      }
    });
  }

  useEffect(() => {
    if (!authUser) return;

    setDisplayNameDraft(authUser.displayName || authUser.username);
    setUsernameDraft(authUser.username);

    const invitedFriend = new URLSearchParams(window.location.search).get("friend");

    if (invitedFriend && !authUser.isGuest) {
      setFriendSearch(invitedFriend);
      setPage("friends");

      fetch(`${API}/api/users/search?q=${encodeURIComponent(invitedFriend)}`, {
        headers: authHeaders()
      })
        .then((r) => r.json())
        .then((d) => setSearchResults(d.users || []))
        .catch(() => {});
    }

    if (!authUser.isGuest) loadFriends();
  }, [authUser?.id]);

  function createRoom() {
    if (!authUser || authUser.isGuest) {
      return setMessage("Guests can join invited rooms only.");
    }

    if (!socket.connected) {
      return setMessage("Connecting to server. Try again in a moment.");
    }

    socket.emit("create-room", {
      username: authUser.username,
      userId: userIdRef.current
    }, (result) => {
      if (!result?.success) {
        return setMessage(result?.message || "Could not create room.");
      }

      setMyRoom(result.code);
      roomRef.current = result.code;
      setRoomCode(result.code);
      setMyRole("owner");
      setMessage("Your room was created successfully!");
      setPage("rooms");
    });
  }

  function joinRoom() {
    if (!roomCode.trim()) return setMessage("Enter the room code.");

    if (!socket.connected) {
      return setMessage("Connecting to server. Try again in a moment.");
    }

    socket.emit("join-room", {
      username: authUser.username,
      code: roomCode.trim().toUpperCase(),
      userId: userIdRef.current
    }, (result) => {
      if (!result?.success) {
        return setMessage(result?.message || "Could not join room.");
      }

      const code = roomCode.trim().toUpperCase();

      setMyRoom(code);
      roomRef.current = code;
      setMembers((old) => old.length ? old : []);
      setMessage("Joined room successfully!");
      setPage("rooms");
    });
  }

  function emitVideoState(video = videoRef.current, source = videoSrcRef.current) {
    if (!video || !source || !roomRef.current || !canManage || applyingRemote.current) return;

    const src = source.startsWith(SERVER_URL)
      ? source.slice(SERVER_URL.length)
      : source;

    socket.emit("video-state", {
      src,
      currentTime: video.currentTime || 0,
      paused: video.paused
    }, (result) => {
      if (result && !result.success) setMessage(result.message);
    });
  }

  function loadUrl() {
    const url = videoUrl.trim();

    if (!/^https?:\/\//i.test(url)) {
      return setMessage("Enter a valid HTTP or HTTPS direct video URL.");
    }

    if (!roomRef.current) return setMessage("Create or join a room first.");
    if (!canManage) return setMessage("Only the owner or an admin can change the shared video.");

    pendingRemoteState.current = null;
    pendingLocalPlay.current = true;

    setIndex(-1);
    setVideoSrc(url);

    socket.emit("video-state", {
      src: url,
      currentTime: 0,
      paused: true
    }, (result) => {
      if (!result?.success) setMessage(result?.message || "Could not share video.");
    });

    setMessage("Video shared with your room!");
    setPage("watch");
  }

  async function uploadVideos(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";

    if (!roomRef.current) return setMessage("Create or join a room before uploading.");
    if (!canManage) return setMessage("Only the owner or an admin can upload videos.");

    const validFiles = files.filter((file) => file.type.startsWith("video/"));

    if (!validFiles.length) return setMessage("Please select valid video files.");

    setUploading(true);

    const uploaded = [];

    try {
      for (let i = 0; i < validFiles.length; i++) {
        const file = validFiles[i];

        setMessage(`Uploading ${i + 1}/${validFiles.length}: ${file.name}`);

        const formData = new FormData();
        formData.append("video", file);

        const response = await fetch(`${SERVER_URL}/upload`, {
          method: "POST",
          headers: {
            "x-room-code": roomRef.current,
            "x-upload-token": uploadToken
          },
          body: formData
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(result.message || "Upload failed.");
        }

        uploaded.push({
          id: `${Date.now()}-${i}-${Math.random()}`,
          name: result.name,
          url: result.url
        });
      }

      const updated = [...playlistRef.current, ...uploaded];

      setList(updated);

      socket.emit("playlist-update", updated, (result) => {
        if (!result?.success) {
          setMessage(result?.message || "Playlist update failed.");
        }
      });

      setMessage(`${uploaded.length} video(s) uploaded and shared!`);
    } catch (error) {
      setMessage(error.message || "Video upload failed.");
    } finally {
      setUploading(false);
    }
  }

  function playPlaylistItem(index) {
    if (!canManage) {
      return setMessage("Members can watch the shared video, but only admins can change it.");
    }

    const item = playlistRef.current[index];
    if (!item) return;

    const full = getVideoUrl(item.url);

    pendingRemoteState.current = null;
    pendingLocalPlay.current = true;

    setIndex(index);
    setVideoSrc(full);

    socket.emit("video-state", {
      src: item.url,
      currentTime: 0,
      paused: true
    }, (result) => {
      if (!result?.success) setMessage(result?.message || "Could not play video.");
    });

    setMessage(`Now playing: ${item.name}`);
    setPage("watch");
  }

  function playNextVideo() {
    if (!canManage) return;

    const next = indexRef.current + 1;

    if (next < playlistRef.current.length) {
      playPlaylistItem(next);
    } else {
      setIndex(-1);
      setMessage("Playlist finished!");
    }
  }

  function updateSharedPlaylist(updated, successMessage) {
    if (!canManage) {
      return setMessage("Only the owner or an admin can edit the playlist.");
    }

    setList(updated);

    socket.emit("playlist-update", updated, (result) => {
      if (!result?.success) {
        setMessage(result?.message || "Playlist update failed.");
      } else if (successMessage) {
        setMessage(successMessage);
      }
    });
  }

  function removePlaylistItem(index) {
    const updated = playlistRef.current.filter((_, i) => i !== index);

    updateSharedPlaylist(updated, "Video removed from shared playlist.");

    if (index === indexRef.current) {
      setVideoSrc("");
      setIndex(-1);
    } else if (index < indexRef.current) {
      setIndex(indexRef.current - 1);
    }
  }

  function clearPlaylist() {
    if (!canManage) return;

    updateSharedPlaylist([], "Shared playlist cleared!");
    setVideoSrc("");
    setIndex(-1);
  }

  function handleVideoLoaded() {
    const video = videoRef.current;

    if (video) video.volume = volumeRef.current;

    if (pendingRemoteState.current) {
      const state = pendingRemoteState.current;
      pendingRemoteState.current = null;
      applyRemoteState(state);
    } else if (pendingLocalPlay.current) {
      pendingLocalPlay.current = false;
      video?.play().catch(() => setMessage("Press Play to start the video."));
    }
  }

  function changeVolume(value) {
    const next = Number(value);

    volumeRef.current = next;
    setVolume(next);

    if (videoRef.current) videoRef.current.volume = next;
  }

  function sendChat(event) {
    event.preventDefault();

    const text = chatInput.trim();

    if (!text || !roomRef.current) return;

    socket.emit("chat-message", text);
    setChatInput("");
  }

  function renameRoom() {
    if (!canManage) return;

    socket.emit("room-rename", roomNameDraft, (result) => {
      setMessage(result?.success ? "Room name updated!" : result?.message || "Could not rename room.");
    });
  }

  function toggleAdmin(member) {
    if (!isOwner || member.role === "owner") return;

    socket.emit("member-set-admin", member.id, (result) => {
      setMessage(result?.success
        ? `${member.username} is now ${result.role === "admin" ? "an admin" : "a member"}.`
        : result?.message || "Could not update role.");
    });
  }

  function kickMember(member) {
    if (!canManage || member.role === "owner") return;

    socket.emit("member-kick", member.id, (result) => {
      setMessage(result?.success
        ? `${member.username} was removed from the room.`
        : result?.message || "Could not remove member.");
    });
  }

  async function copyRoomCode() {
    try {
      await navigator.clipboard.writeText(myRoom);
      setMessage("Room code copied!");
    } catch {
      setMessage(`Room code: ${myRoom}`);
    }
  }

  function PlaylistItems() {
    if (!playlist.length) {
      return (
        <div className="empty-state">
          <div className="empty-icon">♫</div>
          <h3>Your playlist is empty</h3>
          <p>Admins can upload videos for everyone in this room.</p>
        </div>
      );
    }

    return (
      <div className="playlist-list">
        {playlist.map((item, index) => (
          <div
            className={`playlist-item ${currentPlaylistIndex === index ? "active" : ""}`}
            key={item.id || `${item.url}-${index}`}
          >
            <span className="playlist-number">{String(index + 1).padStart(2, "0")}</span>

            <div className="playlist-name">
              <strong title={item.name}>{item.name}</strong>
              <small>{currentPlaylistIndex === index ? "▶ NOW PLAYING" : "SHARED VIDEO"}</small>
            </div>

            {canManage && (
              <button className="icon-button play-small" onClick={() => playPlaylistItem(index)} title="Play">
                ▶
              </button>
            )}

            {canManage && (
              <button className="icon-button remove-small" onClick={() => removePlaylistItem(index)} title="Remove">
                ✕
              </button>
            )}
          </div>
        ))}
      </div>
    );
  }

  if (authLoading) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="auth-logo">🐺 WOLFIXE</div>
          <p>Loading your profile...</p>
        </div>
      </div>
    );
  }

  if (!authUser && guestInvite) {
    return (
      <div className="auth-screen">
        <div className="auth-glow" />

        <form className="auth-card" onSubmit={joinAsGuest}>
          <div className="auth-logo">🐺 WOLFIXE<span> WATCH TOGETHER</span></div>
          <div className="auth-eyebrow">YOU HAVE BEEN INVITED</div>
          <h1>Join as a guest.</h1>
          <p className="auth-description">
            Choose a display name to enter your friend's watch room. No account needed.
          </p>

          <label className="auth-label">Guest name</label>
          <input
            className="text-input"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="Enter your name"
            maxLength={24}
            required
          />

          <button className="primary-button full-button auth-submit">
            Join Watch Party →
          </button>

          <div className="auth-hint">
            Guests can watch shared videos and chat, but cannot manage the room.
          </div>
        </form>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="auth-screen">
        <div className="auth-glow" />

        <form className="auth-card" onSubmit={submitAuth}>
          <div className="auth-logo">🐺 WOLFIXE<span> WATCH TOGETHER</span></div>
          <div className="auth-eyebrow">YOUR ANIME NIGHT STARTS HERE</div>

          <h1>{authMode === "login" ? "Welcome back." : "Join the pack."}</h1>

          <p className="auth-description">
            {authMode === "login"
              ? "Sign in to continue watching together."
              : "Create your Wolfixe account and set up your profile."}
          </p>

          <label className="auth-label">Username</label>
          <input
            className="text-input"
            value={authUsername}
            onChange={(e) => setAuthUsername(e.target.value)}
            placeholder="Enter your username"
            name="username"
            autoComplete="username"
            maxLength={24}
            required
          />

          <label className="auth-label">Password</label>
          <input
            className="text-input"
            type="password"
            value={authPassword}
            onChange={(e) => setAuthPassword(e.target.value)}
            placeholder="Enter your password"
            name="password"
            autoComplete={authMode === "signup" ? "new-password" : "current-password"}
            minLength={8}
            required
          />

          <div className="auth-hint">
            Your username is saved on this device for next time. Your password is never saved by this app.
          </div>

          {authMessage && <div className="auth-error">{authMessage}</div>}

          <button className="primary-button full-button auth-submit" disabled={authBusy}>
            {authBusy
              ? "Please wait..."
              : authMode === "login"
                ? "Sign In →"
                : "Create Account →"}
          </button>

          <div className="auth-switch">
            {authMode === "login" ? "New to Wolfixe?" : "Already have an account?"}
            <button
              type="button"
              onClick={() => {
                setAuthMode(authMode === "login" ? "signup" : "login");
                setAuthMessage("");
              }}
            >
              {authMode === "login" ? "Create account" : "Sign in"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setPage("home")}>
          <span className="brand-wolf">🐺</span>
          <span>WOLF<span className="brand-accent">IXE</span></span>
        </button>

        <nav className="top-navigation">
          {pages.map((item) => (
            <button
              key={item.id}
              className={`nav-link ${page === item.id ? "selected" : ""}`}
              onClick={() => setPage(item.id)}
            >
              <span>{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="topbar-user">
          <div className="profile-avatar">
            {authUser.avatarUrl
              ? <img src={`${SERVER_URL}${authUser.avatarUrl}`} alt="Profile" />
              : (authUser.displayName || authUser.username).charAt(0).toUpperCase()}
          </div>

          <div className="profile-name">
            {authUser.displayName || authUser.username}
            <small>
              @{authUser.username} · {myRoom
                ? myRole.toUpperCase()
                : (authUser.platformRole === "owner"
                  ? "OWNER"
                  : authUser.isGuest
                    ? "GUEST"
                    : "MEMBER")}
            </small>
          </div>

          <button className="icon-button" onClick={() => setPage("settings")} title="Profile settings">
            ⚙
          </button>

          <button className="logout-button" onClick={signOut} title="Sign out">
            ↪
          </button>
        </div>

        <div className={`connection ${connected ? "online" : "offline"}`}>
          <span className="connection-dot" />
          {connected ? "Connected" : "Connecting"}
        </div>
      </header>

      <main className="main-content">
        {page === "home" && (
          <section className="page home-page">
            <div className="hero-glow" />
            <div className="eyebrow"><span className="eyebrow-dot" /> WATCH TOGETHER, ANYWHERE</div>
            <h1 className="hero-title">Your Anime Night.<br /><span>Together.</span></h1>
            <p className="hero-description">
              Watch anime and videos together with your favourite people. Every moment, perfectly shared.
            </p>

            <div className="home-grid">
              <article className="panel room-panel">
                <div className="panel-icon purple-icon">＋</div>
                <h2>Create a Room</h2>
                <p>Start a watch party. You become its owner.</p>
                <div className="signed-in-note">
                  Signed in as <strong>{authUser.displayName || authUser.username}</strong>
                </div>
                <button className="primary-button full-button" onClick={createRoom}>
                  Create Room <span>→</span>
                </button>
              </article>

              <article className="panel room-panel">
                <div className="panel-icon aqua-icon">↗</div>
                <h2>Join a Room</h2>
                <p>Join your friends using their room code.</p>
                <div className="signed-in-note">
                  Signed in as <strong>{authUser.displayName || authUser.username}</strong>
                </div>
                <input
                  className="text-input"
                  placeholder="Enter room code..."
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                />
                <button className="secondary-button full-button" onClick={joinRoom}>
                  Join Room <span>→</span>
                </button>
              </article>
            </div>

            <div className="message-line">{message}</div>

            <div className="quick-stats">
              <div className="stat-card"><span>♙</span><strong>{members.length}</strong><small>Room Members</small></div>
              <div className="stat-card"><span>♫</span><strong>{playlist.length}</strong><small>Playlist Videos</small></div>
              <div className="stat-card"><span>▶</span><strong>{videoSrc ? "1" : "0"}</strong><small>Playing Now</small></div>
            </div>
          </section>
        )}

        {page === "watch" && (
          <section className="page">
            <div className="page-heading">
              <div>
                <div className="eyebrow">YOUR WATCH SPACE</div>
                <h1>Watch <span>Together.</span></h1>
                <p>Everyone in the room can watch; only Owner/Admin controls playback.</p>
              </div>
              <div className="heading-status">{myRoom ? `ROOM ${myRoom}` : "NO ACTIVE ROOM"}</div>
            </div>

            <div className="panel watch-panel">
              {canManage && (
                <div className="url-row">
                  <input
                    className="text-input"
                    type="url"
                    placeholder="Paste direct MP4 video URL..."
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                  />
                  <button className="primary-button" onClick={loadUrl}>Load & Share</button>
                </div>
              )}

              <div className="video-container">
                {videoSrc ? (
                  <video
                    key={videoSrc}
                    ref={videoRef}
                    src={videoSrc}
                    controls={canManage}
                    playsInline
                    onLoadedMetadata={handleVideoLoaded}
                    onPlay={() => emitVideoState()}
                    onPause={() => emitVideoState()}
                    onSeeked={() => emitVideoState()}
                    onEnded={currentPlaylistIndex >= 0 && canManage ? playNextVideo : undefined}
                  />
                ) : (
                  <div className="video-placeholder">
                    <div className="big-play">▶</div>
                    <h3>Your video will appear here</h3>
                    <p>Wait for the room owner or an admin to share a video.</p>
                    <button className="secondary-button" onClick={() => setPage("playlist")}>
                      Open Playlist
                    </button>
                  </div>
                )}
              </div>

              <div className="player-footer">
                <div><span className="live-dot" />{myRoom ? `Watching in ${roomName || myRoom}` : "Not in a room"}</div>
                <label className="volume-inline">
                  🔊
                  <input type="range" min="0" max="1" step="0.05" value={volume} onChange={(e) => changeVolume(e.target.value)} />
                </label>
              </div>
            </div>

            <div className="panel now-playing-panel">
              <div>
                <small>NOW PLAYING</small>
                <h3>{currentPlaylistIndex >= 0 ? playlist[currentPlaylistIndex]?.name : videoSrc || "Nothing playing yet"}</h3>
              </div>
              <button className="text-button" onClick={() => setPage("playlist")}>View Playlist →</button>
            </div>

            <div className="message-line">{message}</div>
          </section>
        )}

        {page === "playlist" && (
          <section className="page">
            <div className="page-heading">
              <div>
                <div className="eyebrow">YOUR SHARED COLLECTION</div>
                <h1>Room <span>Playlist.</span></h1>
                <p>{canManage ? "Upload and manage videos for everyone." : "Shared videos are available for everyone to watch."}</p>
              </div>
              <div className="heading-status">{playlist.length} VIDEOS</div>
            </div>

            {canManage && (
              <div className="panel upload-panel">
                <div className="upload-symbol">＋</div>
                <div className="upload-copy">
                  <h2>Upload & Share Videos</h2>
                  <p>Select multiple video files. They will be shared with everyone in this room.</p>
                </div>
                <label className={`upload-button ${uploading ? "disabled" : ""}`}>
                  {uploading ? "Uploading..." : "＋ Choose Videos"}
                  <input type="file" accept="video/*" multiple onChange={uploadVideos} disabled={uploading} hidden />
                </label>
              </div>
            )}

            <div className="panel playlist-panel">
              <div className="section-header">
                <div>
                  <h2>♫ Shared Playlist</h2>
                  <p>{playlist.length} videos in this room</p>
                </div>
                {canManage && playlist.length > 0 && (
                  <button className="danger-button" onClick={clearPlaylist}>Clear All</button>
                )}
              </div>

              <PlaylistItems />

              {canManage && playlist.length > 0 && (
                <button className="primary-button full-button play-all-button" onClick={() => playPlaylistItem(0)}>
                  ▶ Play Playlist
                </button>
              )}
            </div>

            <div className="message-line">{message}</div>
          </section>
        )}

        {page === "rooms" && (
          <section className="page">
            <div className="page-heading">
              <div>
                <div className="eyebrow">YOUR WATCH PARTY</div>
                <h1>Room <span>Control.</span></h1>
                <p>Manage your room, roles and members.</p>
              </div>
              <div className="heading-status">{myRoom ? myRole.toUpperCase() : "NO ROOM"}</div>
            </div>

            <div className="room-dashboard">
              <div className="panel room-code-panel">
                <div className="panel-icon purple-icon">⌂</div>
                <small>ROOM CODE</small>
                <h2>{myRoom || "------"}</h2>
                <p>{roomName || "Create or join a room from Home."}</p>

                {myRoom && (
                  <div className="invite-actions">
                    <button className="secondary-button" onClick={copyRoomCode}>Copy Room Code</button>
                    <button className="primary-button" onClick={createInviteLink}>Invite Guest ↗</button>
                  </div>
                )}

                {canManage && (
                  <div className="rename-box">
                    <label>Room name</label>
                    <input
                      className="text-input"
                      value={roomNameDraft}
                      maxLength={50}
                      onChange={(e) => setRoomNameDraft(e.target.value)}
                    />
                    <button className="primary-button full-button" onClick={renameRoom}>Save Room Name</button>
                  </div>
                )}

                {myRoom && (
                  <div className="role-note">
                    Your role: <strong className={`role-${myRole}`}>{myRole.toUpperCase()}</strong>
                  </div>
                )}
              </div>

              <div className="panel members-panel">
                <div className="section-header">
                  <div>
                    <h2>♙ Room Members</h2>
                    <p>{members.length} people connected</p>
                  </div>
                  <span className="member-count">{members.length}</span>
                </div>

                {!members.length ? (
                  <div className="empty-state">No members to show yet.</div>
                ) : (
                  <div className="members-list">
                    {members.map((member) => (
                      <div className="member-item" key={member.id}>
                        <div className="avatar-circle">
                          {member.avatarUrl
                            ? <img src={`${SERVER_URL}${member.avatarUrl}`} alt="" />
                            : (member.displayName || member.username).charAt(0).toUpperCase()}
                        </div>

                        <div className="member-name">
                          <strong>{member.displayName || member.username}</strong>
                          <small>
                            @{member.username} · <span className={`role-${member.role}`}>{member.role.toUpperCase()}</span>
                          </small>
                        </div>

                        {isOwner && member.role !== "owner" && (
                          <button className="mini-action" onClick={() => toggleAdmin(member)}>
                            {member.role === "admin" ? "Remove Admin" : "Make Admin"}
                          </button>
                        )}

                        {canManage && member.role !== "owner" && !(myRole === "admin" && member.role === "admin") && (
                          <button className="mini-danger" onClick={() => kickMember(member)}>Remove</button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="message-line">{message}</div>
          </section>
        )}

        {page === "friends" && (
          <section className="page">
            <div className="page-heading">
              <div>
                <div className="eyebrow">YOUR WOLFIXE COMMUNITY</div>
                <h1>Friends <span>& Inbox.</span></h1>
                <p>Add friends, accept requests and send private messages.</p>
              </div>
              <div className="heading-status">{friends.length} FRIENDS</div>
            </div>

            {authUser.isGuest ? (
              <div className="panel">
                <h2>Guest account</h2>
                <p>Sign in with a Wolfixe account to add friends and use private inbox messages.</p>
              </div>
            ) : (
              <>
                <div className="friends-grid">
                  <div className="panel">
                    <div className="section-header">
                      <div>
                        <h2>Find Friends</h2>
                        <p>Search by username</p>
                      </div>
                    </div>

                    <div className="url-row">
                      <input
                        className="text-input"
                        value={friendSearch}
                        onChange={(e) => {
                          setFriendSearch(e.target.value);
                          clearFeedback("friendSearch");
                        }}
                        placeholder="Search username..."
                      />
                      <button className="primary-button" onClick={searchFriends}>Search</button>
                    </div>

                    <InlineFeedback name="friendSearch" />

                    <div className="friends-list">
                      {searchResults.map((u) => (
                        <div className="friend-row" key={u.id}>
                          <div className="avatar-circle">
                            {u.avatarUrl
                              ? <img src={`${SERVER_URL}${u.avatarUrl}`} alt="" />
                              : (u.displayName || u.username)[0].toUpperCase()}
                          </div>

                          <div className="friend-person">
                            <strong>{u.displayName || u.username}</strong>
                            <small>@{u.username} · {(u.platformRole || "member").toUpperCase()}</small>
                          </div>

                          <button className="mini-action" onClick={() => sendFriendRequest(u)}>
                            Add Friend
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="panel">
                    <div className="section-header">
                      <div>
                        <h2>Friend Requests</h2>
                        <p>{friendRequests.length} waiting</p>
                      </div>
                      <button className="text-button" onClick={loadFriends}>Refresh ↻</button>
                    </div>

                    {friendRequests.map((u) => (
                      <div className="friend-row" key={u.id}>
                        <div className="avatar-circle">
                          {u.avatarUrl
                            ? <img src={`${SERVER_URL}${u.avatarUrl}`} alt="" />
                            : (u.displayName || u.username)[0].toUpperCase()}
                        </div>

                        <div className="friend-person">
                          <strong>{u.displayName || u.username}</strong>
                          <small>@{u.username} · {(u.platformRole || "member").toUpperCase()}</small>
                        </div>

                        <button className="primary-button" onClick={() => acceptFriend(u)}>Accept</button>
                      </div>
                    ))}

                    {!friendRequests.length && <div className="empty-state">No new friend requests.</div>}
                  </div>
                </div>

                <div className="friends-grid">
                  <div className="panel">
                    <div className="section-header">
                      <div>
                        <h2>Your Friends</h2>
                        <p>People you have connected with</p>
                      </div>
                    </div>

                    {friends.map((u) => (
                      <button
                        className={`friend-row friend-select ${selectedFriend?.id === u.id ? "active" : ""}`}
                        key={u.id}
                        onClick={() => openDirectMessage(u)}
                      >
                        <div className="avatar-circle">
                          {u.avatarUrl
                            ? <img src={`${SERVER_URL}${u.avatarUrl}`} alt="" />
                            : (u.displayName || u.username)[0].toUpperCase()}
                        </div>

                        <div className="friend-person">
                          <strong>{u.displayName || u.username}</strong>
                          <small>@{u.username} · {(u.platformRole || "member").toUpperCase()}</small>
                        </div>

                        <span>Message →</span>
                      </button>
                    ))}

                    {!friends.length && <div className="empty-state">No friends yet. Search for someone above.</div>}
                  </div>

                  <div className="panel inbox-panel">
                    <div className="section-header">
                      <div>
                        <h2>✉ Inbox</h2>
                        <p>{selectedFriend ? `Chat with ${selectedFriend.username}` : "Choose a friend to start chatting"}</p>
                      </div>
                    </div>

                    <div className="dm-messages">
                      {dmMessages.map((m) => (
                        <div className={`dm-bubble ${m.from === authUser.id ? "mine" : ""}`} key={m.id}>
                          <p>{m.message}</p>
                          <small>{new Date(m.time).toLocaleString()}</small>
                        </div>
                      ))}
                    </div>

                    {selectedFriend && (
                      <form className="chat-form" onSubmit={sendDirectMessage}>
                        <input
                          value={dmInput}
                          onChange={(e) => setDmInput(e.target.value)}
                          maxLength={1000}
                          placeholder="Write a private message..."
                        />
                        <button className="primary-button">Send</button>
                      </form>
                    )}
                  </div>
                </div>
              </>
            )}

            <div className="message-line">{message}</div>
          </section>
        )}

        {page === "settings" && (
          <section className="page">
            <div className="page-heading">
              <div>
                <div className="eyebrow">PERSONALIZE YOUR EXPERIENCE</div>
                <h1>App <span>Settings.</span></h1>
                <p>Manage your Wolfixe preferences.</p>
              </div>
            </div>

            <div className="panel settings-panel">
              <div className="settings-row profile-settings-row">
                <div className="profile-avatar large">
                  {authUser.avatarUrl
                    ? <img src={`${SERVER_URL}${authUser.avatarUrl}`} alt="Profile" />
                    : (authUser.displayName || authUser.username).charAt(0).toUpperCase()}
                </div>

                <div className="profile-settings-copy">
                  <h3>{authUser.displayName || authUser.username}</h3>

                  <p>
                    @{authUser.username} ·{" "}
                    <span className={`profile-role-badge ${authUser.platformRole === "owner" ? "owner-badge" : ""}`}>
                      {authUser.platformRole === "owner" ? "WOLFIXE OWNER" : "MEMBER"}
                    </span>{" "}
                    <span className="profile-role-badge">
                      ROOM: {myRoom ? myRole.toUpperCase() : "NOT IN ROOM"}
                    </span>{" "}
                    <span className="profile-role-badge">{friends.length} FRIENDS</span>
                  </p>

                  <label className="upload-button avatar-upload">
                    Change Photo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={updateAvatar}
                      hidden
                    />
                  </label>

                  <InlineFeedback name="avatar" />

                  <button type="button" className="text-button profile-share" onClick={copyProfileInvite}>
                    Copy Friend Invite Link ↗
                  </button>
                </div>
              </div>

              {!authUser.isGuest && (
                <>
                  <div className="settings-divider" />

                  <form className="account-form" onSubmit={saveProfile}>
                    <div className="section-header">
                      <div>
                        <h3>⚙ Account Details</h3>
                        <p>Change your display name and username.</p>
                      </div>
                    </div>

                    <label>
                      Display Name
                      <input
                        className="text-input"
                        value={displayNameDraft}
                        onChange={(e) => {
                          setDisplayNameDraft(e.target.value);
                          clearFeedback("profile");
                        }}
                        minLength={2}
                        maxLength={32}
                        required
                      />
                    </label>

                    <label>
                      Username
                      <input
                        className="text-input"
                        value={usernameDraft}
                        onChange={(e) => {
                          setUsernameDraft(e.target.value);
                          clearFeedback("profile");
                        }}
                        minLength={3}
                        maxLength={24}
                        pattern="[A-Za-z0-9_]+"
                        required
                      />
                    </label>

                    <button className="primary-button" disabled={profileBusy}>
                      {profileBusy ? "Saving..." : "Save Profile"}
                    </button>

                    <InlineFeedback name="profile" />
                  </form>

                  <div className="settings-divider" />

                  <form className="account-form" onSubmit={changePassword}>
                    <div className="section-header">
                      <div>
                        <h3>🔐 Change Password</h3>
                        <p>Confirm your current password before setting a new one.</p>
                      </div>
                    </div>

                    <label>
                      Current Password
                      <input
                        className="text-input"
                        type="password"
                        value={currentPassword}
                        onChange={(e) => {
                          setCurrentPassword(e.target.value);
                          clearFeedback("password");
                        }}
                        autoComplete="current-password"
                        required
                      />
                    </label>

                    <label>
                      New Password
                      <input
                        className="text-input"
                        type="password"
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          clearFeedback("password");
                        }}
                        minLength={8}
                        maxLength={128}
                        autoComplete="new-password"
                        required
                      />
                    </label>

                    <button className="primary-button" disabled={profileBusy}>
                      {profileBusy ? "Updating..." : "Update Password"}
                    </button>

                    <InlineFeedback name="password" />
                  </form>
                </>
              )}

              <div className="settings-divider" />

              <div className="settings-row">
                <div>
                  <h3>🔊 Playback Volume</h3>
                  <p>Adjust your local video player volume.</p>
                </div>
                <strong>{Math.round(volume * 100)}%</strong>
              </div>

              <input
                className="settings-volume"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={volume}
                onChange={(e) => changeVolume(e.target.value)}
              />

              <div className="settings-divider" />

              <div className="settings-row">
                <div>
                  <h3>🌌 Appearance</h3>
                  <p>Wolfixe Neon Dark Theme</p>
                </div>
                <span className="theme-label">ACTIVE</span>
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div>
                  <h3>🛡️ Your Room Permission</h3>
                  <p>{myRoom ? `Your current role is ${myRole}.` : "Join a room to receive a role."}</p>
                </div>
                <strong>{myRole.toUpperCase()}</strong>
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div>
                  <h3>🌐 Server Connection</h3>
                  <p>{connected ? "Connected to local server" : "Not connected"}</p>
                </div>
                <span className={`theme-label ${connected ? "" : "offline-label"}`}>
                  {connected ? "ONLINE" : "OFFLINE"}
                </span>
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div>
                  <h3>🐺 About Wolfixe</h3>
                  <p>Watch together, anywhere.</p>
                </div>
                <strong>v6.0</strong>
              </div>
            </div>
          </section>
        )}
      </main>

      {myRoom && (
        <aside className="chat-dock">
          <div className="chat-heading">
            <div>
              <strong>Room Chat</strong>
              <small>Messages are visible to everyone</small>
            </div>
            <span className="live-dot" />
          </div>

          <div className="chat-messages">
            {chatMessages.map((entry) => (
              <div className="chat-message" key={entry.id}>
                <div className="chat-author">
                  {entry.avatarUrl
                    ? <img src={`${SERVER_URL}${entry.avatarUrl}`} alt="" />
                    : <span className="chat-avatar-fallback">{entry.username.charAt(0).toUpperCase()}</span>}
                  <strong>{entry.displayName || entry.username}</strong>
                  <span className={`role-${entry.role}`}>{entry.role}</span>
                </div>
                <p>{entry.message}</p>
              </div>
            ))}

            {chatMessages.length === 0 && <p className="chat-empty">Say hello to your room! 👋</p>}
          </div>

          <form className="chat-form" onSubmit={sendChat}>
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              maxLength={500}
              placeholder="Write a message..."
            />
            <button className="primary-button" type="submit">Send</button>
          </form>
        </aside>
      )}

      {avatarEditor && (
        <div className="avatar-editor-overlay" role="dialog" aria-modal="true">
          <div className="avatar-editor">
            <div className="section-header">
              <div>
                <h2>Adjust Profile Photo</h2>
                <p>Zoom and rotate your photo before saving.</p>
              </div>
            </div>

            <div className="avatar-crop-preview">
              <img
                src={avatarEditor}
                alt="Profile preview"
                style={{
                  transform: `scale(${avatarZoom}) rotate(${avatarRotation}deg)`
                }}
              />
            </div>

            <label className="avatar-zoom-control">
              Zoom · {avatarZoom.toFixed(1)}×
              <input
                type="range"
                min="1"
                max="3"
                step="0.1"
                value={avatarZoom}
                onChange={(event) => setAvatarZoom(Number(event.target.value))}
              />
            </label>

            <button
              type="button"
              className="secondary-button full-button"
              onClick={() => setAvatarRotation((value) => (value + 90) % 360)}
            >
              ↻ Rotate 90°
            </button>

            <div className="avatar-editor-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={avatarBusy}
                onClick={() => setAvatarEditor("")}
              >
                Cancel
              </button>

              <button
                type="button"
                className="primary-button"
                disabled={avatarBusy}
                onClick={saveEditedAvatar}
              >
                {avatarBusy ? "Saving..." : "Save Photo"}
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="app-footer">
        <span>🐺 WOLFIXE</span>
        <span>Made with ♥ for your watch party</span>
      </footer>
    </div>
  );
}
