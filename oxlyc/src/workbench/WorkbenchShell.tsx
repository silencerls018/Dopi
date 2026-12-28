import { DRAMA_REVEAL_CANVAS_EVENT } from '../../electron/shared/dramaAnalysisTool';
import React from "react";
import { SceneVideoReviewDialog } from './production/SceneVideoReviewDialog';
import { CANVAS_EDITION } from '../canvasEdition';
import { useTranslation } from "react-i18next";
import "./workbench.css";
import "./workbench-ai.css";
import { OxlycBrand, OxlycLoadingMark } from "../design";
import OxlycAppBar from "../ui/app-shell/OxlycAppBar";
import {
    WorkbenchNavigationItems,
} from "../ui/app-shell/WorkbenchNavigationRail";
import {
    isWorkspaceMode,
    useWorkbenchStore,
    type WorkspaceMode,
} from "./workbenchStore";
import { cn } from "../utils/cn";
import ProjectExplorerSidebar from "./explorer/ProjectExplorerSidebar";
import { lazyWithChunkBoundary } from "../ui/chunkBoundary";
import { WindowControls } from "../ui/app-shell/WindowControls";
import { WorkbenchTitlebarActions } from "../ui/app-shell/WorkbenchTitlebarActions";
import { WorkbenchProjectHeading } from "../ui/app-shell/WorkbenchProjectHeading";
import { handleWindowTitlebarDoubleClick } from "../ui/app-shell/windowTitlebarDoubleClick";
import { AgentWorkBanner } from "./kanban/AgentWorkBanner";
import { canvasTheme } from "./generationCanvas/components/canvasThemePreference";
import type { OfficialBotProps } from "./bots/OfficialHermesBotWorkspace";
import { showInfoToast } from "../utils/showInfoToast";
import type { LocalProjectSummary } from "./library/localProjectStore";
import {
    CanvasFocusModeProvider,
    isCanvasFocusShortcut,
} from "./generationCanvas/components/canvasFocusMode";
import { CreationStarfield } from "./creation/CreationStarfield";
import { useCreationBackgroundMode } from "./creation/creationBackgroundPreference";
import { useGenerationCanvasStore } from "./generationCanvas/store/generationCanvasStore";
import { trackNodeCreations } from "./generationCanvas/store/nodeCreationNotices";
import "./creation/creation-background.css";
import { useMusicCanvasBridge } from './music/useMusicCanvasBridge';
import { useProjectTaskHistoryState } from './project/projectTaskHistoryState';
import { useCanvasOpeningStore } from './generationCanvas/loading/canvasOpeningStore';
import GenerationWorkspace from './generation/GenerationWorkspace';

// 工作区懒加载走容错域（审计 A5）：单个工作区 chunk 失败不拖死其余工作区。
const CreationWorkspace = CANVAS_EDITION ? () => null : lazyWithChunkBoundary(
    "创作区",
    () => import("./creation/CreationWorkspace"),
);
const BotWorkspace = CANVAS_EDITION ? (_props: OfficialBotProps) => null : lazyWithChunkBoundary("BOT 模式", () => import("./bots/OfficialHermesBotWorkspace"));

type WorkbenchShellProps = {
    generation: React.ReactNode;
    generationAi?: React.ReactNode;
    generationAiLayout?: "sidebar" | "overlay";
    projectId?: string | null;
    projectName?: string;
    onBackToLibrary?: () => void;
    onOpenModelCatalog?: () => void;
    onOpenSettings?: () => void;
    onRenameProject?: (name: string) => void;
    projects?: LocalProjectSummary[];
    projectLibrary?: React.ReactNode | ((actions: {
        openProjectCanvas: (projectId: string, canvasId: string) => void;
        leaveLibrary: () => void;
    }) => React.ReactNode);
    onOpenProjectCanvas?: (projectId: string, canvasId: string) => void;
    onOpenProject?: (projectId: string) => void;
};

const STEP_PARAM_BY_MODE: Record<WorkspaceMode, string> = {
    creation: "create",
    generation: "generate",
    preview: "generate",
};

const MODE_BY_STEP_PARAM: Record<string, WorkspaceMode> = {
    create: "creation",
    creation: "creation",
    generate: "generation",
    generation: "generation",
    preview: "generation",
};

type WorkspaceSlotProps = {
    active: boolean;
    keepLayout?: boolean;
    children: React.ReactNode;
    label: string;
};

function WorkspaceLoading({ label }: { label: string }): React.JSX.Element {
    const { t } = useTranslation();
    const loadingLabel = t("workspace.loading", { label });
    return (
        <div
            className={cn(
                "workbench-shell__loading",
                "w-full h-full bg-workbench-bg grid place-items-center",
            )}
            aria-label={loadingLabel}
        >
            {/* pending 规范 #1:懒加载占位不再是空白色块,给可见品牌 spinner */}
            <OxlycLoadingMark size={28} label={loadingLabel} />
        </div>
    );
}

function WorkspaceSlot({
    active,
    keepLayout = false,
    children,
    label,
}: WorkspaceSlotProps): React.JSX.Element {
    const setSlot = React.useCallback((element: HTMLDivElement | null) => {
        if (element) element.inert = !active;
    }, [active]);
    return (
        <div
            ref={setSlot}
            className={cn(
                "workbench-shell__workspace",
                "w-full h-full min-w-0 min-h-0",
                !active && keepLayout && "absolute inset-0 invisible pointer-events-none",
            )}
            aria-hidden={!active || undefined}
            hidden={!active && !keepLayout}>
            <React.Suspense
                fallback={active ? <WorkspaceLoading label={label} /> : null}>
                {children}
            </React.Suspense>
        </div>
    );
}

function readWorkspaceModeFromUrl(): WorkspaceMode {
    if (typeof window === "undefined") return "generation";
    try {
        const step = String(
            new URL(window.location.href).searchParams.get("step") || "",
        ).trim();
        return MODE_BY_STEP_PARAM[step] || "generation";
    } catch {
        return "generation";
    }
}


function writeWorkspaceModeToUrl(mode: WorkspaceMode): void {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const step = STEP_PARAM_BY_MODE[mode];
    if (url.searchParams.get("step") === step) return;
    url.searchParams.set("step", step);
    window.history.replaceState(null, "", url.toString());
}

export default function WorkbenchShell({
    generation,
    generationAi,
    generationAiLayout = "sidebar",
    projectId,
    projectName,
    onBackToLibrary,
    onOpenSettings,
    onRenameProject,
    projects = [],
    projectLibrary,
    onOpenProjectCanvas,
    onOpenProject,
}: WorkbenchShellProps): React.JSX.Element {
    React.useLayoutEffect(trackNodeCreations, []);
    useMusicCanvasBridge(projectId);
    const { t } = useTranslation();
    const projectReading = useCanvasOpeningStore(state => state.reading);
    const bodyRef = React.useRef<HTMLElement>(null);
    const actionsRef = React.useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
        if (bodyRef.current) bodyRef.current.inert = projectReading;
        if (actionsRef.current) actionsRef.current.inert = projectReading;
    }, [projectReading]);
    const resetAt = useProjectTaskHistoryState((state) => state.cutoffs[projectId ?? ''] ?? 0);
    const workspaceMode = useWorkbenchStore((state) => CANVAS_EDITION ? 'generation' : state.workspaceMode);
    const canvasSkin = canvasTheme.useValue();
    const setWorkspaceMode = useWorkbenchStore(
        (state) => state.setWorkspaceMode,
    );
    const categories = useWorkbenchStore((state) => state.categories);
    const [mountedWorkspaceModes, setMountedWorkspaceModes] = React.useState<
        WorkspaceMode[]
    >(() => [workspaceMode]);
    const [canvasFocusMode, setCanvasFocusMode] = React.useState(false);
    const canvasFocusModeRef = React.useRef(false);
    const fullscreenTransitionRef = React.useRef(false);
    const [projectLibraryActive, setProjectLibraryActive] = React.useState(false);
    const [botMode, setBotMode] = React.useState(false);
    const [mountedBotProject, setMountedBotProject] = React.useState<string | null>(null);
    React.useEffect(() => {
        if (CANVAS_EDITION || !projectId || projectReading) return;
        if (botMode) {
            setMountedBotProject(projectId);
            return;
        }
        const hasVisitedBotWebapp = window.oxlycDesktop?.agentRuntime?.hasVisitedBotWebapp;
        if (mountedBotProject === projectId || !hasVisitedBotWebapp) return;
        // Returning BOT projects can authenticate their own hidden guest while the canvas is in use.
        let cancelled = false;
        const idle = window.requestIdleCallback(() => {
            void hasVisitedBotWebapp(projectId).then(visited => {
                if (!cancelled && visited) setMountedBotProject(projectId);
            }).catch(() => {});
        }, { timeout: 2000 });
        return () => { cancelled = true; window.cancelIdleCallback(idle); };
    }, [botMode, projectId, projectReading, mountedBotProject]);
    const creationBackgroundMode = useCreationBackgroundMode();
    const creationStarfieldActive = workspaceMode === "creation" && creationBackgroundMode === "starfield";

    React.useEffect(() => {
        setProjectLibraryActive(false);
    }, [projectId, projectReading]);

    React.useEffect(() => {
        setProjectLibraryActive(false);
    }, [workspaceMode, botMode]);

    // 仅 win32 自绘标题栏：mac/Linux 保持原生窗口 chrome，不渲染 windowbar（P4 通用·按平台分流）。
    const isWindows = window.oxlycDesktop?.platform === "win32";
    const applyCanvasFocusMode = React.useCallback((focused: boolean) => {
        canvasFocusModeRef.current = focused;
        setCanvasFocusMode(focused);
    }, []);

    // Native fullscreen notifications include HTML video fullscreen. They must
    // never enable/disable canvas focus mode: only an explicit Tab owns this UI.

    React.useEffect(() => {
        // store 是 workspaceMode 的唯一真相源：打开项目时各入口已显式设好模式
        // （openProject 常规→generation、newProject 新建→creation）。挂载时直接沿用 store，并把 URL
        // 同步成它——不回读 URL 的 ?step（hash 路由下它在 search 段、跨导航会残留，曾导致
        // 打开项目落错 tab）。?step 仅作为浏览器前进/后退（popstate）的载体。
        const initialMode = useWorkbenchStore.getState().workspaceMode;
        writeWorkspaceModeToUrl(initialMode);

        const onPopState = () => {
            setWorkspaceMode(readWorkspaceModeFromUrl());
        };
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, [setWorkspaceMode]);

    React.useEffect(() => {
        // The official BOT page controls the live canvas camera, including when opened from creation.
        const neededMode = botMode ? "generation" : workspaceMode;
        setMountedWorkspaceModes((current) =>
            current.includes(neededMode)
                ? current
                : [...current, neededMode],
        );
    }, [workspaceMode, botMode]);

    React.useEffect(() => {
        if (workspaceMode !== "generation" || botMode) {
            const desktopWindow = window.oxlycDesktop?.window;
            if (isWindows && desktopWindow?.setFullscreen && canvasFocusModeRef.current) {
                applyCanvasFocusMode(false);
                fullscreenTransitionRef.current = false;
                void desktopWindow.setFullscreen(false)
                    .catch(() => undefined);
            } else {
                applyCanvasFocusMode(false);
            }
            return undefined;
        }
        let active = true;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (useCanvasOpeningStore.getState().reading) return;
            // Let video fullscreen keep its own keyboard/navigation behavior.
            if (document.fullscreenElement || event.repeat) return;
            if (!isCanvasFocusShortcut(event)) return;
            event.preventDefault();
            if (fullscreenTransitionRef.current) return;

            const next = !canvasFocusModeRef.current;
            const desktopWindow = window.oxlycDesktop?.window;
            if (!isWindows || !desktopWindow?.setFullscreen) {
                applyCanvasFocusMode(next);
                return;
            }

            fullscreenTransitionRef.current = true;
            applyCanvasFocusMode(next);
            void desktopWindow.setFullscreen(next)
                .then(() => {
                    if (!active || canvasFocusModeRef.current !== next) return;
                    fullscreenTransitionRef.current = false;
                    // Electron can report the old native state during a window
                    // transition. The user's request, not media state, owns focus.
                    applyCanvasFocusMode(next);
                })
                .catch(() => {
                    if (!active || canvasFocusModeRef.current !== next) return;
                    fullscreenTransitionRef.current = false;
                    applyCanvasFocusMode(!next);
                });
        };
        window.addEventListener("keydown", handleKeyDown, true);
        return () => {
            active = false;
            fullscreenTransitionRef.current = false;
            window.removeEventListener("keydown", handleKeyDown, true);
        };
    }, [applyCanvasFocusMode, isWindows, workspaceMode, botMode]);

    const handleWorkspaceModeChange = React.useCallback(
        (mode: WorkspaceMode) => {
            if (!isWorkspaceMode(mode)) return;
            setProjectLibraryActive(false);
            setWorkspaceMode(mode);
            writeWorkspaceModeToUrl(mode);
        },
        [setWorkspaceMode],
    );

    const handleBotModeChange = React.useCallback((active: boolean) => {
        setProjectLibraryActive(false);
        setBotMode(active);
    }, []);

    // Consume each click only after the current project's authenticated guest is ready.
    // A later ordinary visit to BOT must leave the user's selected conversation alone.
    const pendingSession = React.useRef<{ projectId: string; resetAt: number; profile: string; sessionId: string; opening?: boolean } | null>(null);
    React.useLayoutEffect(() => {
        if (!botMode || pendingSession.current?.projectId !== projectId || pendingSession.current?.resetAt !== resetAt) pendingSession.current = null;
    }, [botMode, projectId, resetAt]);
    const openBotSession = React.useCallback((profile: string, sessionId: string) => {
        if (!projectId || projectReading || !profile || !sessionId) return;
        pendingSession.current = { projectId, resetAt, profile, sessionId };
        handleBotModeChange(true);
    }, [projectId, projectReading, resetAt, handleBotModeChange]);
    const focusPendingSession = React.useCallback(async (viewId: string) => {
        const target = pendingSession.current;
        if (!target || target.opening) return;
        target.opening = true;
        const focus = () => window.oxlycDesktop?.agentRuntime?.focusBotWebappSession?.(viewId, target.profile, target.sessionId).catch(() => false);
        let opened = await focus();
        // On a cold start the guest's first layout can be superseded by the
        // authenticated document. Retry once, with the same project and view.
        if (!opened && pendingSession.current === target) {
            await new Promise(resolve => window.setTimeout(resolve, 600));
            if (pendingSession.current !== target) return;
            opened = await focus();
        }
        if (pendingSession.current !== target) return;
        pendingSession.current = null;
        if (!opened) {
            handleBotModeChange(false);
            showInfoToast(t('botMode.sessionUnavailable'));
        }
    }, [handleBotModeChange, t]);

    React.useEffect(() => {
        const reveal = (event: Event) => {
            const request = (event as CustomEvent).detail;
            if (request?.projectId !== projectId) return;
            if (request.openAssistant && canvasFocusModeRef.current) {
                applyCanvasFocusMode(false);
                fullscreenTransitionRef.current = false;
                if (isWindows) void window.oxlycDesktop?.window?.setFullscreen?.(false).catch(() => undefined);
            }
            setBotMode(false);
            handleWorkspaceModeChange("generation");
        };
        window.addEventListener(DRAMA_REVEAL_CANVAS_EVENT, reveal);
        return () => window.removeEventListener(DRAMA_REVEAL_CANVAS_EVENT, reveal);
    }, [projectId, handleWorkspaceModeChange, applyCanvasFocusMode, isWindows]);

    const handleRevealTaskNode = React.useCallback((nodeId: string) => {
        setBotMode(false);
        handleWorkspaceModeChange("generation");
        useGenerationCanvasStore.getState().selectNodes([nodeId]);
    }, [handleWorkspaceModeChange]);

    const leaveProjectLibrary = React.useCallback(() => {
        setProjectLibraryActive(false);
        setBotMode(false);
    }, []);

    const handleOpenProjectCanvas = React.useCallback((nextProjectId: string, canvasId: string) => {
        leaveProjectLibrary();
        onOpenProjectCanvas?.(nextProjectId, canvasId);
    }, [leaveProjectLibrary, onOpenProjectCanvas]);

    const canvasActive = workspaceMode === "generation" && !botMode && !projectLibraryActive;
    const projectHeading = projectId && !projectReading ? (
        <WorkbenchProjectHeading key={projectId} projectId={projectId} projectName={projectName}
            onRenameProject={onRenameProject} canvasActive={canvasActive} />
    ) : null;

    return (
        <div
            className={cn(
                "workbench-shell",
                "flex flex-col w-full h-full min-h-0",
                "bg-workbench-bg text-workbench-ink",
                'font-oxlyc-sans [font-feature-settings:"cv02","cv03","cv04","tnum"]',
            )}
            data-canvas-focus={canvasFocusMode ? "true" : undefined}
            data-canvas-shell={canvasActive ? canvasSkin : undefined}
            data-workspace-mode={workspaceMode}
            data-creation-background={creationStarfieldActive ? "starfield" : undefined}>
            {creationStarfieldActive ? <CreationStarfield fullscreen /> : null}
            {isWindows && !canvasFocusMode ? (
                <div
                    className={cn(
                        "workbench-windowbar",
                        "app-drag",
                        "relative flex h-8 w-full shrink-0 items-center",
                        "bg-workbench-surface text-workbench-ink",
                    )}
                    aria-label={t("appBar.windowTitleBar")}
                    onDoubleClick={handleWindowTitlebarDoubleClick}
                >
                    {/* 品牌回归纯品牌（§1.5 归位）：过去这颗钮一钮四用（品牌 + 上手手册 + 明暗 + 检查更新），
                        四件事已各自归位到设置「关于」/「通用」。mac 那面（OxlycAppBar）同步处理，两平台一致。 */}
                    <span
                        className={cn(
                            "workbench-windowbar__brand",
                            "app-no-drag relative z-[2] inline-flex h-full items-center pl-4 pr-3",
                            "text-workbench-ink",
                        )}
                    >
                        <OxlycBrand markSize={18} wordSize={14} />
                    </span>
                    {projectHeading}
                    <div
                        className="app-drag relative z-[1] h-full flex-1"
                        data-window-drag-region="true"
                        aria-hidden="true"
                    />
                    <div ref={actionsRef} className="h-full shrink-0">
                        <WorkbenchTitlebarActions projectId={projectId} projectName={projectName} onRevealTaskNode={handleRevealTaskNode} />
                    </div>
                    <WindowControls className="relative z-[2]" />
                </div>
            ) : null}
            {!canvasFocusMode && !isWindows ? <div ref={actionsRef} className="shrink-0"><OxlycAppBar
                workspaceMode={workspaceMode}
                onWorkspaceModeChange={handleWorkspaceModeChange}
                projectName={projectName}
                onBackToLibrary={onBackToLibrary}
                onOpenSettings={onOpenSettings}
                projectHeading={projectHeading}
                botMode={botMode}
                onBotModeChange={handleBotModeChange}
                onRevealTaskNode={handleRevealTaskNode}
                projectId={projectId}
            /></div> : null}

            {/* 看板 Agent 工作状态横幅：谁在干活 / 谁干完了（Issue #73）。 */}
            {!CANVAS_EDITION && !canvasFocusMode && !botMode ? <AgentWorkBanner onOpenSession={projectReading ? undefined : openBotSession} /> : null}

            {/* 项目库在各工作区常驻；资源与分组面板沿用生成区原有行为。 */}
            {projectReading ? <span className="sr-only" role="status">{t('studio.canvasOpening.reading')}</span> : null}
            <main
                ref={bodyRef}
                className={cn(
                    "workbench-shell__body",
                    "relative min-w-0 min-h-0 overflow-clip flex flex-1",
                )} aria-busy={projectReading}>
                {/* 所有工作区共享项目入口；生成区继续显示完整素材与分组导航。 */}
                {!canvasFocusMode ? (
                    <ProjectExplorerSidebar
                        projectsOnly={workspaceMode !== "generation" || botMode}
                        railOnly={botMode && !projectLibraryActive}
                        projectId={projectId ?? null}
                        categories={categories}
                        projects={projects}
                        libraryActive={projectLibraryActive}
                        onLibraryViewChange={setProjectLibraryActive}
                        onOpenProjectCanvas={handleOpenProjectCanvas}
                        onOpenProject={onOpenProject}
                        bottomNavigation={
                            <WorkbenchNavigationItems
                                workspaceMode={workspaceMode}
                                onWorkspaceModeChange={handleWorkspaceModeChange}
                                botMode={botMode}
                                onBotModeChange={handleBotModeChange}
                                projectLibraryActive={projectLibraryActive}
                                onOpenSettings={onOpenSettings}
                            />
                        }
                    />
                ) : null}
                <div className='flex-1 min-w-0 min-h-0 relative'>
                    {projectReading && (workspaceMode !== "generation" || botMode) ? (
                        <div className="absolute inset-0 z-30"><WorkspaceLoading label={t('studio.canvasOpening.reading')} /></div>
                    ) : null}
                    {projectId && (botMode || mountedBotProject === projectId) ? (
                        <WorkspaceSlot active={botMode && !projectLibraryActive} label={t("botMode.button")}>
                            <BotWorkspace key={`${projectId}:${resetAt}`} projectId={projectId} projectReady={!projectReading} active={botMode && !projectLibraryActive && !projectReading} onActive={focusPendingSession} />
                        </WorkspaceSlot>
                    ) : null}
                    {projectLibraryActive ? (
                        <div className="absolute inset-0 z-20 overflow-auto bg-workbench-bg">
                            {typeof projectLibrary === 'function'
                                ? projectLibrary({ openProjectCanvas: handleOpenProjectCanvas, leaveLibrary: leaveProjectLibrary })
                                : projectLibrary}
                        </div>
                    ) : null}
                    {mountedWorkspaceModes.includes("creation") ? (
                        <WorkspaceSlot
                            active={!botMode && workspaceMode === "creation" && !projectLibraryActive}
                            label={t("workspace.creation")}>
                            <CreationWorkspace />
                        </WorkspaceSlot>
                    ) : null}
                    {mountedWorkspaceModes.includes("generation") ? (
                        <WorkspaceSlot
                            active={!botMode && workspaceMode === "generation" && !projectLibraryActive}
                            keepLayout={botMode}
                            label={t("workspace.generation")}>
                            <CanvasFocusModeProvider value={canvasFocusMode}>
                                <GenerationWorkspace
                                    canvas={generation}
                                    aiSidebar={generationAi}
                                    aiLayout={generationAiLayout}
                                />
                            </CanvasFocusModeProvider>
                        </WorkspaceSlot>
                    ) : null}
                </div>
            </main>
            <SceneVideoReviewDialog projectId={projectId} />
        </div>
    );
}
