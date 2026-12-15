"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key2 of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key2) && key2 !== except)
        __defProp(to, key2, { get: () => from[key2], enumerable: !(desc = __getOwnPropDesc(from, key2)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// electron/i18n/uiRuntime.ts
var uiRuntime = {
  "antigravityCliAgyWasNotFoundInstallIt": { "zh": "\u672A\u68C0\u6D4B\u5230 Antigravity \u547D\u4EE4\u884C\uFF08agy\uFF09\u3002\u5B89\u88C5\u540E\u9700\u4EA4\u4E92\u5F0F\u8FD0\u884C\u4E00\u6B21 agy \u5B8C\u6210\u767B\u5F55\u3002", "en": "Antigravity CLI (agy) was not found. Install it and run agy interactively to sign in." },
  "antigravitySignInCheckTimedOutCheckYour": { "zh": "Antigravity \u767B\u5F55\u72B6\u6001\u68C0\u67E5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u5237\u65B0\u3002", "en": "Antigravity sign-in check timed out. Check your connection and refresh." },
  "antigravityIsNotSignedInRunAgyIn": { "zh": "Antigravity \u5C1A\u672A\u767B\u5F55\u3002\u5728\u7EC8\u7AEF\u8FD0\u884C\u4E00\u6B21 agy \u5B8C\u6210\u767B\u5F55\u540E\u5237\u65B0\u3002", "en": "Antigravity is not signed in. Run agy in a terminal to sign in, then refresh." },
  "couldNotReadAntigravityModelsExitCodeCheck": { "zh": "\u65E0\u6CD5\u8BFB\u53D6 Antigravity \u6A21\u578B\u5217\u8868\uFF08\u9000\u51FA\u7801 {{value1}}\uFF09\uFF0C\u8BF7\u68C0\u67E5\u767B\u5F55\u6216\u7248\u672C\u517C\u5BB9\u6027\u3002", "en": "Could not read Antigravity models (exit code {{value1}}). Check sign-in status and version compatibility." },
  "preparingTheMatchingHermesInterfaceTheCurrentPage": { "zh": "\u6B63\u5728\u51C6\u5907\u540C\u7248\u672C Hermes \u5D4C\u5165\u754C\u9762\uFF1B\u5F53\u524D\u9875\u9762\u4FDD\u6301\u53EF\u7528\u2026", "en": "Preparing the matching Hermes interface. The current page remains available\u2026" },
  "installingDependenciesInAnIsolatedEnvironmentTheCurrent": { "zh": "\u6B63\u5728\u72EC\u7ACB\u73AF\u5883\u5B89\u88C5\u65B0\u7248\u4F9D\u8D56\uFF1B\u5F53\u524D Hermes \u4FDD\u6301\u8FD0\u884C\u2026", "en": "Installing dependencies in an isolated environment. The current Hermes runtime remains active\u2026" },
  "startingTheCandidateGatewayAndVerifyingRoleRouting": { "zh": "\u6B63\u5728\u542F\u52A8\u5019\u9009\u7F51\u5173\u5E76\u9A8C\u6536\u89D2\u8272\u8DEF\u7531\u4E0E\u7BA1\u7406\u63A5\u53E3\u2026", "en": "Starting the candidate gateway and verifying role routing and management APIs\u2026" },
  "finishingWorkAndPausingHermesAgentThroughIts": { "zh": "\u6B63\u5728\u901A\u8FC7\u5B98\u65B9\u6D41\u7A0B\u6536\u5C3E\u5E76\u6682\u505C Hermes Agent\u2026", "en": "Finishing work and pausing Hermes Agent through its official lifecycle\u2026" },
  "restartingHermesAgent": { "zh": "\u6B63\u5728\u91CD\u65B0\u542F\u52A8 Hermes Agent\u2026", "en": "Restarting Hermes Agent\u2026" },
  "verifyingHermesRuntimeAndManagementPages": { "zh": "\u6B63\u5728\u9A8C\u6536 Hermes \u8FD0\u884C\u4E0E\u7BA1\u7406\u9875\u9762\u63A5\u53E3\u2026", "en": "Verifying Hermes runtime and management pages\u2026" },
  "synchronizingTheEmbeddedInterfaceAndRuntimeSelectionFor": { "zh": "\u6B63\u5728\u540C\u6B65\u5D4C\u5165\u754C\u9762\u4E0E\u4E0B\u6B21\u542F\u52A8\u7684\u7248\u672C\u9009\u62E9\u2026", "en": "Synchronizing the embedded interface and runtime selection for the next launch\u2026" },
  "theUpdateDidNotFinishRestoringThePrevious": { "zh": "\u66F4\u65B0\u672A\u5B8C\u6210\uFF0C\u6B63\u5728\u6062\u590D\u66F4\u65B0\u524D\u7684 Hermes \u6838\u5FC3\u2026", "en": "The update did not finish. Restoring the previous Hermes runtime\u2026" },
  "restoringHermes": { "zh": "\u6B63\u5728\u6062\u590D Hermes\uFF1A{{value1}}", "en": "Restoring Hermes: {{value1}}" },
  "nativeDefault": { "zh": "\u539F\u751F\u9ED8\u8BA4", "en": "Native default" },
  "background": { "zh": "\u80CC\u666F", "en": "Background" },
  "opaque": { "zh": "\u4E0D\u900F\u660E", "en": "Opaque" },
  "transparent": { "zh": "\u900F\u660E", "en": "Transparent" },
  "unknownEndpoint": { "zh": "\u672A\u77E5\u7AEF\u70B9 {{value1}} {{value2}}", "en": "Unknown endpoint {{value1}} {{value2}}" },
  "theRequestBodyIsNotValidJson": { "zh": "\u8BF7\u6C42\u4F53\u4E0D\u662F\u5408\u6CD5 JSON", "en": "The request body is not valid JSON" },
  "noUsableUserTextInMessages": { "zh": "messages \u91CC\u6CA1\u6709\u53EF\u7528\u7684\u7528\u6237\u6587\u672C", "en": "No usable user text in messages" },
  "theModelSelectedForThisTaskIsInvalid": { "zh": "\u672C\u6B21\u4EFB\u52A1\u7684\u6A21\u578B\u9009\u62E9\u65E0\u6548\u3002", "en": "The model selected for this task is invalid." },
  "selectQoderExeQoderCnExeOrQodercli": { "zh": "\u9009\u62E9 Qoder.exe\u3001Qoder CN.exe \u6216 qodercli.exe", "en": "Select Qoder.exe, Qoder CN.exe, or qodercli.exe" },
  "noCompatibleQoderQoderCnCliWasFound": { "zh": "\u672A\u68C0\u6D4B\u5230\u53EF\u7528\u7684 Qoder / Qoder CN \u547D\u4EE4\u884C\u5165\u53E3\uFF0C\u8BF7\u68C0\u67E5\u5B89\u88C5\u4F4D\u7F6E\u6216\u7248\u672C\u517C\u5BB9\u6027\u3002", "en": "No compatible Qoder / Qoder CN CLI was found. Check installation and version compatibility." },
  "qoderSignInCheckTimedOut": { "zh": "Qoder \u767B\u5F55\u72B6\u6001\u68C0\u67E5\u8D85\u65F6\u3002", "en": "Qoder sign-in check timed out." },
  "selectTheOfficialCodebuddyCliTheBundledOfficial": { "zh": "\u9009\u62E9\u5B98\u65B9 CodeBuddy CLI\uFF08\u9ED8\u8BA4\u4F7F\u7528\u968F\u5E94\u7528\u63D0\u4F9B\u7684\u5B98\u65B9 SDK\uFF09", "en": "Select the official CodeBuddy CLI (the bundled official SDK is used by default)" },
  "officialCodebuddyCliNotFoundUpdateTheApp": { "zh": "\u672A\u627E\u5230\u5B98\u65B9 CodeBuddy CLI\uFF0C\u8BF7\u66F4\u65B0\u5E94\u7528\u6216\u9009\u62E9\u5B98\u65B9 CLI\u3002", "en": "Official CodeBuddy CLI not found. Update the app or select the official CLI." },
  "waitingForACrewReply": { "zh": "\u7B49\u5F85\u5C97\u4F4D\u56DE\u590D", "en": "Waiting for a crew reply" },
  "dispatchStatusNeedsVerification": { "zh": "\u6D3E\u5DE5\u72B6\u6001\u5F85\u6838\u5B9E", "en": "Dispatch status needs verification" },
  "statusNeedsVerification": { "zh": "\u72B6\u6001\u5F85\u6838\u5B9E", "en": "Status needs verification" },
  "selectAReferenceFolder": { "zh": "\u9009\u62E9\u53C2\u8003\u6587\u4EF6\u5939", "en": "Select a reference folder" },
  "director": { "zh": "\u5BFC\u6F14", "en": "Director" },
  "actingDirector": { "zh": "\u8868\u6F14\u6307\u5BFC", "en": "Acting Director" },
  "directorOfPhotography": { "zh": "\u6444\u5F71\u6307\u5BFC", "en": "Director of Photography" },
  "artDirector": { "zh": "\u7F8E\u672F", "en": "Art Director" },
  "shortDramaAssistant": { "zh": "\u77ED\u5267\u521B\u4F5C\u5C0F\u52A9\u624B", "en": "Short drama assistant" },
  "developIdeasIntoShortDramasAndComicsIncluding": { "zh": "\u966A\u4F60\u628A\u7075\u611F\u5199\u6210\u77ED\u5267\u3001\u6F2B\u5267\uFF0C\u5B8C\u6210\u5267\u672C\u3001\u8D44\u4EA7\u8BBE\u5B9A\u3001\u5206\u955C\u548C\u56FE\u7247\u89C6\u9891\u63D0\u793A\u8BCD\u3002", "en": "Develop ideas into short dramas and comics, including scripts, asset designs, storyboards, and image/video prompts." },
  "visualDirectorAssistant": { "zh": "\u89C6\u89C9\u5BFC\u6F14\u5C0F\u52A9\u624B", "en": "Visual director assistant" },
  "turnStoriesIntoCharacterDesignsScenesStoryboardsAnd": { "zh": "\u628A\u6545\u4E8B\u53D8\u6210\u89D2\u8272\u8BBE\u5B9A\u3001\u573A\u666F\u3001\u5206\u955C\u4E0E\u89C6\u9891\u63D0\u793A\u8BCD\uFF0C\u517C\u987E\u753B\u9762\u98CE\u683C\u548C\u8DE8\u955C\u4E00\u81F4\u6027\u3002", "en": "Turn stories into character designs, scenes, storyboards, and video prompts with consistent visual style across shots." },
  "preferredAspectRatio": { "zh": "\u671F\u671B\u6BD4\u4F8B", "en": "Preferred aspect ratio" },
  "preferredResolution": { "zh": "\u671F\u671B\u5206\u8FA8\u7387", "en": "Preferred resolution" },
  "refreshedModelsAndVoices": { "zh": "\u5DF2\u5237\u65B0 {{value1}} \u4E2A\u6A21\u578B\u3001{{value2}} \u4E2A\u97F3\u8272\u3002{{value3}}{{value4}}", "en": "Refreshed {{value1}} models and {{value2}} voices. {{value3}}{{value4}}" },
  "couldNotRefreshElevenlabs": { "zh": "ElevenLabs \u5237\u65B0\u5931\u8D25\u3002", "en": "Could not refresh ElevenLabs." },
  "voiceCreated": { "zh": "\u97F3\u8272\u300C{{value1}}\u300D\u5DF2\u521B\u5EFA\uFF08{{value2}}\uFF09\u3002{{value3}}{{value4}}", "en": "Voice \u201C{{value1}}\u201D created ({{value2}}). {{value3}}{{value4}}" },
  "duration": { "zh": "\u65F6\u957F", "en": "Duration" },
  "seconds": { "zh": "{{value1}} \u79D2", "en": "{{value1}} seconds" },
  "vocals": { "zh": "\u4EBA\u58F0", "en": "Vocals" },
  "instrumental": { "zh": "\u7EAF\u97F3\u4E50", "en": "Instrumental" },
  "allowVocals": { "zh": "\u5141\u8BB8\u4EBA\u58F0", "en": "Allow vocals" },
  "stemSeparation": { "zh": "\u5206\u8F68\u65B9\u5F0F", "en": "Stem separation" },
  "2StemsVocalsAccompaniment": { "zh": "2 \u8F68 \xB7 \u4EBA\u58F0 / \u4F34\u594F", "en": "2 stems \xB7 Vocals / accompaniment" },
  "6StemsSeparateInstruments": { "zh": "6 \u8F68 \xB7 \u4E50\u5668\u7EC6\u5206", "en": "6 stems \xB7 Separate instruments" },
  "voice": { "zh": "\u97F3\u8272", "en": "Voice" },
  "stability": { "zh": "\u7A33\u5B9A\u6027", "en": "Stability" },
  "voiceSimilarity": { "zh": "\u97F3\u8272\u76F8\u4F3C\u5EA6", "en": "Voice similarity" },
  "outputFormat": { "zh": "\u8F93\u51FA\u683C\u5F0F", "en": "Output format" },
  "mp3ModelRecommendedQuality": { "zh": "MP3 \xB7 \u6A21\u578B\u63A8\u8350\u97F3\u8D28", "en": "MP3 \xB7 Model-recommended quality" },
  "mp3192KbpsRequiresASupportedPlan": { "zh": "MP3 \xB7 192 kbps\uFF08\u9700\u5957\u9910\u652F\u6301\uFF09", "en": "MP3 \xB7 192 kbps (requires a supported plan)" },
  "wav441KhzRequiresASupportedPlan": { "zh": "WAV \xB7 44.1 kHz\uFF08\u9700\u5957\u9910\u652F\u6301\uFF09", "en": "WAV \xB7 44.1 kHz (requires a supported plan)" },
  "inputAudio": { "zh": "\u8F93\u5165\u97F3\u9891", "en": "Input audio" },
  "describeTheMusicalStyleMoodAndInstruments": { "zh": "\u63CF\u8FF0\u97F3\u4E50\u98CE\u683C\u3001\u60C5\u7EEA\u548C\u4E50\u5668", "en": "Describe the musical style, mood, and instruments" },
  "enterDialogueAndChooseAVoice": { "zh": "\u8F93\u5165\u53F0\u8BCD\uFF0C\u9009\u62E9\u97F3\u8272", "en": "Enter dialogue and choose a voice" },
  "connectOrUploadAudio": { "zh": "\u8FDE\u63A5\u6216\u4E0A\u4F20\u4E00\u4E2A\u97F3\u9891", "en": "Connect or upload audio" },
  "preserveThePerformanceAndConvertToTheTarget": { "zh": "\u4FDD\u7559\u539F\u58F0\u7684\u8868\u6F14\uFF0C\u8F6C\u6362\u4E3A\u76EE\u6807\u97F3\u8272\uFF1B\u6700\u957F 5 \u5206\u949F", "en": "Preserve the performance and convert to the target voice; up to 5 minutes" },
  "removeBackgroundNoise": { "zh": "\u53BB\u9664\u80CC\u666F\u566A\u58F0", "en": "Remove background noise" },
  "close": { "zh": "\u5173\u95ED", "en": "Close" },
  "on": { "zh": "\u5F00\u542F", "en": "On" },
  "referenceStrength": { "zh": "\u53C2\u8003\u5F3A\u5EA6", "en": "Reference strength" },
  "low": { "zh": "\u4F4E", "en": "Low" },
  "medium": { "zh": "\u4E2D", "en": "Medium" },
  "high": { "zh": "\u9AD8", "en": "High" },
  "veryHigh": { "zh": "\u5F88\u9AD8", "en": "Very high" },
  "chooseAReferenceClipUpTo30Seconds": { "zh": "\u9009\u62E9\u6700\u957F 30 \u79D2\u7684\u53C2\u8003\u7247\u6BB5\uFF0C\u751F\u6210\u65B0\u914D\u4E50", "en": "Choose a reference clip up to 30 seconds to generate new music" },
  "replaceTheSelectedSectionAndRetainTheRest": { "zh": "\u66FF\u6362\u9009\u5B9A\u7247\u6BB5\uFF0C\u5176\u4F59\u90E8\u5206\u6CBF\u7528\u539F\u66F2", "en": "Replace the selected section and retain the rest of the original track" },
  "voiceDeletedExistingAudioFilesArePreservedSelect": { "zh": "\u5DF2\u5220\u9664\u97F3\u8272\u300C{{value1}}\u300D\u3002\u5DF2\u6709\u914D\u97F3\u6587\u4EF6\u4FDD\u7559\uFF0C\u4F7F\u7528\u8BE5\u97F3\u8272\u7684\u8282\u70B9\u9700\u8981\u91CD\u65B0\u9009\u62E9\u97F3\u8272\u3002{{value2}}", "en": "Voice \u201C{{value1}}\u201D deleted. Existing audio files are preserved. Select another voice for nodes using it. {{value2}}" },
  "libtvMcpAuthorizationExpiredAuthorizeAgainRegularBot": { "zh": "LibTV MCP \u6388\u6743\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u6388\u6743\uFF1B\u666E\u901A BOT \u804A\u5929\u4E0D\u53D7\u5F71\u54CD\u3002", "en": "LibTV MCP authorization expired. Authorize again; regular BOT chat is unaffected." },
  "libtvMcpConnectionCheckFailedCheckYourConnection": { "zh": "LibTV MCP \u8FDE\u63A5\u672A\u901A\u8FC7\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216\u91CD\u65B0\u6388\u6743\u3002", "en": "LibTV MCP connection check failed. Check your connection or authorize again." },
  "libtvMcpAuthorizedCliSignInIsUnchanged": { "zh": "LibTV MCP \u5DF2\u6388\u6743\uFF0CCLI \u767B\u5F55\u4FDD\u6301\u4E0D\u53D8\u3002", "en": "LibTV MCP authorized. CLI sign-in is unchanged." },
  "libtvMcpAuthorizationWasCancelledOrTimedOut": { "zh": "LibTV MCP \u6388\u6743\u5DF2\u53D6\u6D88\u6216\u8D85\u65F6\u3002", "en": "LibTV MCP authorization was cancelled or timed out." },
  "libtvMcpAuthorizationIsIncompleteTryAgain": { "zh": "LibTV MCP \u6388\u6743\u672A\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5\u3002", "en": "LibTV MCP authorization is incomplete. Try again." },
  "couldNotSynchronizeAgentConfigurationRestartTheApp": { "zh": "Agent \u914D\u7F6E\u540C\u6B65\u5931\u8D25\uFF0C\u8BF7\u91CD\u542F\u5E94\u7528\u540E\u68C0\u67E5\u8FDE\u63A5\u3002", "en": "Could not synchronize Agent configuration. Restart the app and check the connection." },
  "libtvMcpIsAuthorizedButAgentConfigurationSync": { "zh": "LibTV MCP \u5DF2\u6388\u6743\uFF0C\u4F46 Agent \u914D\u7F6E\u540C\u6B65\u5931\u8D25\uFF0C\u8BF7\u91CD\u542F\u9879\u76EE\u540E\u70B9\u51FB\u201C\u68C0\u67E5\u8FDE\u63A5\u201D\u3002", "en": "LibTV MCP is authorized, but Agent configuration sync failed. Restart the project and click Check connection." },
  "noUsableModelParametersWereFoundExistingModels": { "zh": "\u6CA1\u6709\u83B7\u53D6\u5230\u53EF\u7528\u7684\u6A21\u578B\u53C2\u6570\uFF0C\u73B0\u6709\u6A21\u578B\u4FDD\u6301\u4E0D\u53D8\u3002", "en": "No usable model parameters were found. Existing models are unchanged." },
  "syncedModelsModelsAreUnsupportedOrUnreadableTheir": { "zh": "\u5DF2\u540C\u6B65 {{value1}} \u4E2A\u6A21\u578B\uFF1B{{value2}} \u4E2A\u6A21\u578B\u6682\u672A\u517C\u5BB9\u6216\u8BFB\u53D6\u5931\u8D25\uFF0C\u4FDD\u7559\u539F\u914D\u7F6E\u3002", "en": "Synced {{value1}} models. {{value2}} models are unsupported or unreadable; their existing configuration is preserved." },
  "syncedModels": { "zh": "\u5DF2\u540C\u6B65 {{value1}} \u4E2A\u6A21\u578B\u3002", "en": "Synced {{value1}} models." },
  "modelSyncFailed": { "zh": "\u6A21\u578B\u540C\u6B65\u5931\u8D25", "en": "Model sync failed" },
  "parametersSynchronizedWithLibtv": { "zh": "\u53C2\u6570\u5DF2\u4E0E LibTV \u540C\u6B65", "en": "Parameters synchronized with LibTV" },
  "referenceImage": { "zh": "\u53C2\u8003\u56FE", "en": "Reference image" },
  "firstFrame": { "zh": "\u9996\u5E27", "en": "First frame" },
  "lastFrame": { "zh": "\u5C3E\u5E27", "en": "Last frame" },
  "audio": { "zh": "\u97F3\u9891", "en": "Audio" },
  "generateWithThisModelSOfficialParameters": { "zh": "\u4F7F\u7528\u5F53\u524D\u6A21\u578B\u7684\u5B98\u65B9\u53C2\u6570\u751F\u6210", "en": "Generate with this model\u2019s official parameters" },
  "referenceVideo": { "zh": "\u53C2\u8003\u89C6\u9891", "en": "Reference video" },
  "referenceAudio": { "zh": "\u53C2\u8003\u97F3\u9891", "en": "Reference audio" },
  "connectReferenceMediaSupportedByThisMode": { "zh": "\u8FDE\u63A5\u6B64\u6A21\u5F0F\u5BF9\u5E94\u7684\u53C2\u8003\u7D20\u6750", "en": "Connect reference media supported by this mode" },
  "connectAtLeastOneSupportedReferenceAsset": { "zh": "\u81F3\u5C11\u8FDE\u63A5\u4E00\u9879\u53D7\u652F\u6301\u7684\u53C2\u8003\u7D20\u6750", "en": "Connect at least one supported reference asset" },
  "updateOiioiiToUseTheVerifiedCompatibleOfficial": { "zh": "\u8BF7\u66F4\u65B0 OiiOii \u7EC4\u4EF6\uFF0C\u4EE5\u4F7F\u7528\u5DF2\u9A8C\u8BC1\u517C\u5BB9\u7684\u5B98\u65B9 CLI\u3002", "en": "Update OiiOii to use the verified compatible official CLI." },
  "couldNotRefreshRunninghubModelsExistingModelsAre": { "zh": "RunningHub \u6A21\u578B\u5237\u65B0\u5931\u8D25\uFF0C\u4FDD\u7559\u539F\u6A21\u578B\u3002", "en": "Could not refresh RunningHub models. Existing models are preserved." },
  "checkingExistingComfyuiAndPythonInstallations": { "zh": "\u6B63\u5728\u68C0\u67E5\u5DF2\u6709 ComfyUI \u548C Python", "en": "Checking existing ComfyUI and Python installations" },
  "localEnvironmentReady": { "zh": "\u672C\u5730\u73AF\u5883\u5DF2\u5C31\u7EEA \xB7 {{value1}}", "en": "Local environment ready \xB7 {{value1}}" },
  "selectAnExistingComfyuiInstallationFolderContainingMain": { "zh": "\u9009\u62E9\u5DF2\u6709 ComfyUI \u5B89\u88C5\uFF08\u542B main.py \u7684\u76EE\u5F55\u6216\u4FBF\u643A\u5305\u6839\u76EE\u5F55\uFF09", "en": "Select an existing ComfyUI installation (folder containing main.py or portable package root)" },
  "selectThePythonExecutableUsedByThisComfyui": { "zh": "\u9009\u62E9\u8BE5 ComfyUI \u4F7F\u7528\u7684 Python \u53EF\u6267\u884C\u6587\u4EF6", "en": "Select the Python executable used by this ComfyUI installation" },
  "selectAnInstallationLocationAnOxlycComfyuiSubfolder": { "zh": "\u9009\u62E9 Dopi \u7BA1\u7406\u73AF\u5883\u7684\u5B89\u88C5\u4F4D\u7F6E", "en": "Select an installation location for the Dopi-managed environment" },
  "startingComfyuiInitialLoadingMayTakeAFew": { "zh": "\u6B63\u5728\u542F\u52A8 ComfyUI\uFF0C\u9996\u6B21\u52A0\u8F7D\u53EF\u80FD\u9700\u8981\u6570\u5206\u949F", "en": "Starting ComfyUI. Initial loading may take a few minutes" },
  "comfyuiReady": { "zh": "ComfyUI \u5DF2\u5C31\u7EEA \xB7 {{value1}}", "en": "ComfyUI ready \xB7 {{value1}}" },
  "connectToAnExistingServiceOrInstallAn": { "zh": "\u8FDE\u63A5\u5DF2\u6709\u670D\u52A1\u6216\u5B89\u88C5\u72EC\u7ACB\u73AF\u5883", "en": "Connect to an existing service or install an isolated environment" },
  "reusingTheRunningComfyuiService": { "zh": "\u5DF2\u590D\u7528\u8FD0\u884C\u4E2D\u7684 ComfyUI", "en": "Reusing the running ComfyUI service" },
  "preparingTheComfyuiEnvironment": { "zh": "\u6B63\u5728\u51C6\u5907 ComfyUI \u73AF\u5883", "en": "Preparing the ComfyUI environment" },
  "operationCancelledExistingFilesAndPartialDownloadsAre": { "zh": "\u5DF2\u53D6\u6D88\u672C\u6B21\u64CD\u4F5C\uFF1B\u5DF2\u6709\u6587\u4EF6\u548C\u4E0B\u8F7D\u65AD\u70B9\u4FDD\u7559", "en": "Operation cancelled. Existing files and partial downloads are preserved" },
  "serviceStoppedTheEnvironmentAndWorkflowsArePreserved": { "zh": "\u670D\u52A1\u5DF2\u505C\u6B62\uFF0C\u73AF\u5883\u548C\u5DE5\u4F5C\u6D41\u5DF2\u4FDD\u7559\uFF0C\u53EF\u91CD\u65B0\u542F\u52A8", "en": "Service stopped. The environment and workflows are preserved and can be restarted" },
  "checkingDiskSpaceAndInstallationFolder": { "zh": "\u6B63\u5728\u68C0\u67E5\u78C1\u76D8\u548C\u5B89\u88C5\u76EE\u5F55", "en": "Checking disk space and installation folder" },
  "reusingTheIsolatedEnvironmentInThisFolder": { "zh": "\u5DF2\u590D\u7528\u6B64\u76EE\u5F55\u7684\u72EC\u7ACB\u73AF\u5883", "en": "Reusing the isolated environment in this folder" },
  "downloadingSha256WillBeVerifiedWhenComplete": { "zh": "\u4E0B\u8F7D {{value1}}\uFF0C\u5B8C\u6210\u540E\u6821\u9A8C SHA-256", "en": "Downloading {{value1}}; SHA-256 will be verified when complete" },
  "extractingTheIsolatedPythonRuntimeAndBackend": { "zh": "\u6B63\u5728\u89E3\u538B\u72EC\u7ACB Python \u548C\u540E\u7AEF", "en": "Extracting the isolated Python runtime and backend" },
  "installingBundledDependenciesOfflineFirstInstallationMayTake": { "zh": "\u6B63\u5728\u5B89\u88C5\u5305\u5185\u4F9D\u8D56\uFF08\u79BB\u7EBF\uFF09\uFF0C\u9996\u6B21\u5B89\u88C5\u53EF\u80FD\u9700\u8981\u6570\u5206\u949F", "en": "Installing bundled dependencies offline. First installation may take a few minutes" },
  "isolatedEnvironmentStarted": { "zh": "\u72EC\u7ACB\u73AF\u5883\u5DF2\u542F\u52A8", "en": "Isolated environment started" },
  "nvidiaRtx50SeriesCuda13": { "zh": "NVIDIA RTX 50 \u7CFB\u5217 \xB7 CUDA 13", "en": "NVIDIA RTX 50 series \xB7 CUDA 13" },
  "cpuSlowerNoDedicatedGpuRequired": { "zh": "CPU \xB7 \u8F83\u6162\uFF0C\u65E0\u9700\u72EC\u7ACB\u663E\u5361", "en": "CPU \xB7 Slower; no dedicated GPU required" },
  "untitledWorkflow": { "zh": "\u672A\u547D\u540D\u5DE5\u4F5C\u6D41", "en": "Untitled workflow" },
  "workflowHasUnsavedChangesTheWindowRemainsOpen": { "zh": "\u5DE5\u4F5C\u6D41\u5C1A\u672A\u4FDD\u5B58\uFF0C\u7A97\u53E3\u5DF2\u4FDD\u7559", "en": "Workflow has unsaved changes; the window remains open" },
  "originalWorkflow": { "zh": "\u539F\u5DE5\u4F5C\u6D41", "en": "Original workflow" },
  "comfyuiSaveOrStopIsIncompleteExitPaused": { "zh": "ComfyUI \u4FDD\u5B58\u6216\u505C\u6B62\u672A\u5B8C\u6210\uFF0C\u5DF2\u6682\u505C\u9000\u51FA", "en": "ComfyUI save or stop is incomplete; exit paused" },
  "serviceRunning": { "zh": "\u670D\u52A1\u8FD0\u884C\u4E2D", "en": "Service running" },
  "anotherEnvironmentUsesThisAddressChooseAnotherIn": { "zh": "\u6B64\u5730\u5740\u5DF2\u88AB\u5176\u4ED6\u73AF\u5883\u4F7F\u7528\uFF0C\u8BF7\u5728\u8282\u70B9\u7684\u73AF\u5883\u8BBE\u7F6E\u4E2D\u91CD\u65B0\u9009\u62E9\u3002", "en": "Another environment uses this address. Choose another in the node\u2019s environment settings." },
  "serviceStoppedOrDisconnectedCachedPagesCanBe": { "zh": "\u670D\u52A1\u5DF2\u505C\u6B62\u6216\u8FDE\u63A5\u4E0D\u53EF\u7528\u3002\u53EF\u67E5\u770B\u548C\u7F16\u8F91\u7F13\u5B58\u9875\u9762\uFF1B\u8FD0\u884C\u524D\u8BF7\u542F\u52A8\u670D\u52A1\u3002", "en": "Service stopped or disconnected. Cached pages can be viewed and edited; start the service before running." },
  "importToMyWorkflowsMultipleSelection": { "zh": "\u5BFC\u5165\u5230\u6211\u7684\u5DE5\u4F5C\u6D41\uFF08\u53EF\u591A\u9009\uFF09", "en": "Import to My workflows (multiple selection)" },
  "downloadAPersonalWorkflow": { "zh": "\u4E0B\u8F7D\u4E2A\u4EBA\u5DE5\u4F5C\u6D41", "en": "Download a personal workflow" },
  "exportCurrentWorkflow": { "zh": "\u5BFC\u51FA\u5F53\u524D\u5DE5\u4F5C\u6D41", "en": "Export current workflow" },
  "myWorkflows": { "zh": "\u6211\u7684\u5DE5\u4F5C\u6D41", "en": "My workflows" },
  "comfyuiWorkflow": { "zh": "ComfyUI \u5DE5\u4F5C\u6D41", "en": "ComfyUI Workflow" },
  "userStoppedTheTaskInOxlyc": { "zh": "\u7528\u6237\u5728 Dopi \u4E2D\u505C\u6B62\u4EFB\u52A1", "en": "User stopped the task in Dopi" },
  "audioOnlySourcesMustBeAnArrayOf": { "zh": '\u7EAF\u58F0\u97F3\u6765\u6E90\u987B\u4E3A\u59D3\u540D\u5B57\u7B26\u4E32\u6570\u7EC4\uFF0C\u4F8B\u5982 ["\u65C1\u767D"]\uFF1B\u5B9E\u9645\u5728\u573A\u4F46\u6682\u65F6\u753B\u5916\u7684\u4EBA\u7269\u4E0D\u8981\u653E\u5165\u6B64\u8868\u3002', "en": 'Audio-only sources must be an array of names, such as ["Narrator"]. Do not include physically present characters who are temporarily off-screen.' },
  "isListedAsBothAudioOnlyAndPhysically": { "zh": "\u201C{{value1}}\u201D\u540C\u65F6\u88AB\u58F0\u660E\u4E3A\u7EAF\u58F0\u97F3\u6765\u6E90\u548C\u5B9E\u9645\u8868\u6F14\u4EBA\u7269\u3002\u8BF7\u5BFC\u6F14\u786E\u8BA4\u5176\u662F\u5426\u5728\u573A\uFF0C\u4E0D\u80FD\u4EE5\u7EAF\u58F0\u97F3\u6807\u8BB0\u8DF3\u8FC7\u771F\u5B9E\u7AD9\u4F4D\u3002", "en": "\u201C{{value1}}\u201D is listed as both audio-only and physically performing. Ask the director to confirm their presence; audio-only flags must not bypass actual blocking." },
  "theLatestDeliveryChangesSpeakersFromTheUpstream": { "zh": "\u6700\u65B0\u4EA4\u4ED8\u7684\u8BF4\u8BDD\u4EBA\u4E0E\u4E0A\u6E38\u65B9\u6848\u4E0D\u540C\uFF0C\u4FDD\u7559\u6700\u65B0\u4EA4\u4ED8\u5E76\u63D0\u9192", "en": "The latest delivery changes speakers from the upstream plan. Keep the latest delivery and flag the difference" },
  "rainyNightPlatformScene": { "zh": "\u96E8\u591C\u6708\u53F0\u573A\u666F", "en": "Rainy night platform scene" },
  "useAMotivatedLightingChangeToEmphasizeThe": { "zh": "\u4EBA\u7269\u4F5C\u51FA\u51B3\u5B9A\u65F6\u4EE5\u6709\u52A8\u673A\u7684\u5149\u53D8\u5F3A\u5316\u620F\u773C", "en": "Use a motivated lighting change to emphasize the moment the character decides" },
  "stableIdentity": { "zh": "\u8EAB\u4EFD\u7A33\u5B9A", "en": "Stable identity" },
  "directorRootTask": { "zh": "\u5BFC\u6F14\u6839\u4EFB\u52A1", "en": "Director root task" },
  "finalAssembly": { "zh": "\u6700\u7EC8\u5408\u6210", "en": "Final assembly" },
  "firstUseKanbanShowToObtainBodyVersion": { "zh": "{{value1}}\u3002\u5148 kanban_show \u53D6\u5F97 body_version\uFF0C\u518D\u7528 kanban_update_dispatch \u540C\u6B65\u5C1A\u672A\u5F00\u5DE5\u7684\u6B63\u6587\uFF1B\u8BC4\u8BBA\u4E0D\u80FD\u66FF\u4EE3\u6B63\u6587", "en": "{{value1}}. First use kanban_show to obtain body_version, then kanban_update_dispatch to update work that has not started. Comments cannot replace the task body" },
  "provideTheActualDepartmentalPlanNotOnlyIdentity": { "zh": "\u987B\u63D0\u4F9B\u672C\u5C97\u4F4D\u5B9E\u9645\u65B9\u6848\uFF0C\u4E0D\u80FD\u53EA\u4EA4\u8EAB\u4EFD\u548C\u65F6\u957F", "en": "Provide the actual departmental plan, not only identity and duration" },
  "isMissingTheDepartmentalPlanCompleteThisSection": { "zh": "{{value1}} \u7F3A\u5C11\u672C\u5C97\u4F4D\u5B9E\u9645\u65B9\u6848\uFF1B\u8865\u9F50\u6B64\u6BB5\u5373\u53EF\uFF0C\u4E0D\u8981\u91CD\u5199\u5DF2\u6709\u6BB5\u843D", "en": "{{value1}} is missing the departmental plan. Complete this section without rewriting existing sections" },
  "provideSpecificProfessionalDetailNotEmptyOrPlaceholder": { "zh": "\u5FC5\u987B\u63D0\u4F9B\u5177\u4F53\u4E13\u4E1A\u8BF4\u660E\uFF0C\u4E0D\u80FD\u7559\u7A7A\u6216\u53EA\u5199\u5F85\u5B9A\u7B49\u5360\u4F4D\u56DE\u7B54\uFF1B\u4E0D\u8981\u6C42\u56FA\u5B9A\u4E2D\u82F1\u672F\u8BED\u6392\u7248", "en": "Provide specific professional detail, not empty or placeholder answers. No fixed bilingual terminology layout is required" },
  "explainTheSourceAndRationaleOfTheAspect": { "zh": "\u5FC5\u987B\u8BF4\u660E\u753B\u5E45\u8BBE\u5B9A\u6765\u6E90\u53CA\u7406\u7531\uFF1B\u7528\u6237/UI \u5DF2\u9501\u5B9A\u65F6\u4E0D\u5F97\u64C5\u6539\uFF0C\u672A\u77E5\u65F6\u660E\u786E\u5EFA\u8BAE\u6216\u7F3A\u5931", "en": "Explain the source and rationale of the aspect ratio. Do not change a user/UI lock; if unknown, state a recommendation or missing information" },
  "reviewThisUnitAgainstTheReplacementDepartmentalHandoff": { "zh": "\u5BF9\u7167\u66FF\u6362\u90E8\u95E8 handoff \u590D\u6838\u6B64\u5355\u5143\uFF0C\u53EA\u4FEE\u6539\u53D7\u5F71\u54CD\u7684\u6444\u5F71\u3001\u706F\u5149\u548C\u8FDE\u7EED\u6027\u8868\u8FF0\uFF1B\u5176\u4F59\u6B63\u6587\u4FDD\u6301\u539F\u6837", "en": "Review this unit against the replacement departmental handoff. Update only affected cinematography, lighting, and continuity; preserve the rest" },
  "deliveryChecksUnavailable": { "zh": "\u4EA4\u4ED8\u68C0\u67E5\u4E0D\u53EF\u7528", "en": "Delivery checks unavailable" },
  "newProductionMustFollowTheConfirmedVideoPrompt": { "zh": "\u672C\u8F6E\u65B0\u5236\u4F5C\u5FC5\u987B\u6309\u5DF2\u786E\u8BA4\u7684\u89C6\u9891\u63D0\u793A\u8BCD\u76EE\u5F55\u4EA4\u4ED8\uFF1B\u5386\u53F2 SWS \u4EC5\u7528\u4E8E\u8BFB\u53D6\u5386\u53F2\u4EFB\u52A1", "en": "New production must follow the confirmed video prompt outline; historical SWS is for reading old tasks only" },
  "requiredDepartmentsMustBeAnArrayOfDispatched": { "zh": "required_departments \u5FC5\u987B\u662F\u5DF2\u6D3E\u5DE5\u79CD\u6570\u7EC4\uFF1B\u6444\u5F71\u3001\u706F\u5149\u3001\u7F8E\u672F\u5361\u5DF2\u5B58\u5728\u65F6\u53EF\u7531\u7CFB\u7EDF\u6309\u771F\u5B9E\u5B50\u5361\u8865\u9F50", "en": "required_departments must be an array of dispatched departments. Existing cinematography, lighting, and art cards may supply it from actual child tasks" },
  "requiredDepartmentsMayContainOnlyCinematographerGafferAnd": { "zh": "required_departments \u53EA\u80FD\u5305\u542B cinematographer\u3001gaffer\u3001production-designer\uFF1B\u5F53\u524D {{value1}}", "en": "required_departments may contain only cinematographer, gaffer, and production-designer; received {{value1}}" },
  "mustBeAnArrayDirectlyUnderBriefAlongside": { "zh": "{{value1}} \u5FC5\u987B\u76F4\u63A5\u4F4D\u4E8E brief \u4E0B\u4E14\u4E3A\u6570\u7EC4\uFF0C\u4E0E acting_direction \u5E73\u7EA7\uFF1B\u53EA\u4FEE\u6B63\u6B64\u5B57\u6BB5\uFF0C\u4FDD\u7559\u5176\u4ED6\u5DF2\u5199\u5185\u5BB9", "en": "{{value1}} must be an array directly under brief, alongside acting_direction. Fix only this field and preserve existing content" },
  "eachEntryInMustBeAnObjectPreserve": { "zh": "{{value1}} \u7684\u6BCF\u9879\u987B\u662F\u5BF9\u8C61\uFF0C\u4FDD\u7559\u5176\u4ED6\u5DF2\u5199\u6761\u76EE", "en": "Each entry in {{value1}} must be an object. Preserve other entries" },
  "eachMustSeeRequirementsEntryMustBeAn": { "zh": "must_see_requirements \u7684\u6BCF\u9879\u987B\u662F\u5BF9\u8C61", "en": "Each must_see_requirements entry must be an object" },
  "departmentsMustBeActualDirectChildrenOfThis": { "zh": "\u90E8\u95E8\u5FC5\u987B\u662F\u672C\u8F6E\u6839\u5361\u7684\u771F\u5B9E\u76F4\u63A5\u5B50\u4EFB\u52A1", "en": "Departments must be actual direct children of this round\u2019s root task" },
  "createOneFinalAssemblyCardDependingOnThis": { "zh": "\u987B\u5148\u521B\u5EFA\u552F\u4E00\u6700\u7EC8\u5408\u6210\u5361\u5E76\u4F9D\u8D56\u672C\u8F6E\u771F\u5B9E\u90E8\u95E8\u5361\uFF0C\u518D\u5B8C\u6210\u6839\u5361", "en": "Create one final assembly card depending on this round\u2019s actual department cards before completing the root task" },
  "lacksActualContentCompleteOnlyThisUnitS": { "zh": "{{value1}}\u7F3A\u5C11\u5B9E\u9645\u5185\u5BB9\uFF1B\u53EA\u8865\u8BE5\u5355\u5143\u672C\u680F\u76EE\uFF0C\u4FDD\u7559\u5176\u4ED6\u5DF2\u4FDD\u5B58\u6B63\u6587\u3002\u5185\u90E8\u7AD9\u4F4D\u8868\u4E0D\u4F1A\u4EE3\u5199\u53EF\u89C1\u753B\u9762\uFF1B\u9759\u6B62\u753B\u9762\u4E5F\u987B\u660E\u786E\u4EBA\u7269/\u7269\u4F53\u3001\u56FA\u5B9A\u673A\u4F4D\u548C\u6301\u7EED\u72B6\u6001\u3002", "en": "{{value1}} lacks actual content. Complete only this unit\u2019s section and preserve saved text. Blocking tables cannot replace visible scene descriptions; static shots must specify people/objects, fixed camera, and sustained state." },
  "wasNotProvidedTheHeadingIsPreservedNo": { "zh": "{{value1}}\u672A\u63D0\u4F9B\uFF1B\u5DF2\u4FDD\u7559\u6807\u9898\uFF0C\u4E0D\u7F16\u9020\u5185\u5BB9", "en": "{{value1}} was not provided. The heading is preserved; no content is invented" },
  "durationsAndEventTimingMustUseIntegerSeconds": { "zh": "\u672C\u6B21\u5236\u4F5C\u8981\u6C42\u65F6\u957F\u4E0E\u4E8B\u4EF6\u65F6\u5E8F\u4E25\u683C\u4F7F\u7528\u6574\u6570\u79D2\uFF1B\u8BF7\u91CD\u65B0\u89C4\u5212\uFF0C\u4E0D\u8981\u76F4\u63A5\u56DB\u820D\u4E94\u5165\u7834\u574F\u52A8\u4F5C\u548C\u5BF9\u767D\u3002", "en": "Durations and event timing must use integer seconds. Replan instead of rounding and disrupting action or dialogue." },
  "deliveryAcceptanceIsTemporarilyDisabledNoAutomaticRework": { "zh": "\u4EA4\u4ED8\u9A8C\u6536\u5DF2\u6682\u65F6\u7981\u7528\uFF0C\u4E0D\u521B\u5EFA\u81EA\u52A8\u8FD4\u5DE5\u4EFB\u52A1", "en": "Delivery acceptance is temporarily disabled; no automatic rework tasks will be created" },
  "qualityNotesOnlyDeliveryContinuesWithoutReworkTasks": { "zh": "\u4EC5\u6709\u8D28\u91CF\u63D0\u9192\uFF0C\u4EA4\u4ED8\u7EE7\u7EED\uFF0C\u4E0D\u521B\u5EFA\u8FD4\u5DE5\u4EFB\u52A1", "en": "Quality notes only; delivery continues without rework tasks" },
  "systemErrorAutomaticReworkPausedRestoreTheCheck": { "zh": "\u7CFB\u7EDF\u6545\u969C\uFF0C\u6682\u505C\u81EA\u52A8\u8FD4\u5DE5\uFF1B\u6062\u590D\u68C0\u67E5\u73AF\u5883\u540E\u91CD\u8BD5\uFF0C\u4E0D\u6D88\u8017\u521B\u4F5C\u8F6E\u6B21", "en": "System error: automatic rework paused. Restore the check environment and retry; no creative round is consumed" },
  "deliveryFirstPolicyFillEssentialOmissionsOnceIn": { "zh": "\u672C\u4EFB\u52A1\u4F7F\u7528\u4EA4\u4ED8\u4F18\u5148\u7B56\u7565\uFF1B\u53EA\u5728\u539F\u4EFB\u52A1\u8865\u9F50\u5FC5\u8981\u7F3A\u9879\u4E00\u6B21\uFF0C\u4E0D\u81EA\u52A8\u91CD\u6D3E\u5267\u7EC4\u3002\u539F\u6587\u548C\u95EE\u9898\u5DF2\u4FDD\u7559\u3002", "en": "Delivery-first policy: fill essential omissions once in the original task without redispatching the crew. Original text and issues are preserved." },
  "theDirectorRevisionHasNoUniqueSourceRoot": { "zh": "\u5BFC\u6F14\u4FEE\u8BA2\u7F3A\u5C11\u552F\u4E00\u6765\u6E90\u6839\u5361\uFF0C\u672A\u6D3E\u5DE5", "en": "The director revision has no unique source root task; not dispatched" },
  "revisionSourceIsNotADirectorRootTask": { "zh": "\u4FEE\u8BA2\u6765\u6E90\u4E0D\u662F\u5BFC\u6F14\u6839\u5361\uFF0C\u672A\u6D3E\u5DE5", "en": "Revision source is not a director root task; not dispatched" },
  "automaticDirectorRevisionsApplyOnlyToVerifiedVideo": { "zh": "\u6B64\u81EA\u52A8\u5BFC\u6F14\u4FEE\u8BA2\u4EC5\u5904\u7406\u53EF\u786E\u8BA4\u7684 video_prompt \u6839\u5361\uFF0C\u672A\u6D3E\u5DE5", "en": "Automatic director revisions apply only to verified video_prompt root tasks; not dispatched" },
  "theDirectorHasRevisedTwiceIdentifyUnresolvedPlot": { "zh": "\u5BFC\u6F14\u5DF2\u4FEE\u8BA2\u4E24\u8F6E\uFF1B\u9700\u8981\u660E\u786E\u5C1A\u672A\u89E3\u51B3\u7684\u5267\u60C5\u6216\u7EA6\u675F\u51B2\u7A81\uFF0C\u7981\u6B62\u518D\u6B21\u6D3E\u540C\u4E00\u7EC4\u4EFB\u52A1", "en": "The director has revised twice. Identify unresolved plot or constraint conflicts before repeating the same assignments" },
  "reworkChainIsIncompleteNotDispatched": { "zh": "\u8FD4\u5DE5\u94FE\u5C1A\u4E0D\u5B8C\u6574\uFF0C\u672A\u6D3E\u5DE5\uFF1A{{value1}}", "en": "Rework chain is incomplete; not dispatched: {{value1}}" },
  "couldNotCreateACompleteRepairChainNot": { "zh": "\u65E0\u6CD5\u5EFA\u7ACB\u5B8C\u6574\u4FEE\u8865\u94FE\uFF0C\u672A\u6D3E\u5DE5\uFF1A{{value1}}", "en": "Could not create a complete repair chain; not dispatched: {{value1}}" },
  "completeThePromptUsingTheCurrentTemplate": { "zh": "\u8BF7\u6309\u5F53\u524D\u6A21\u677F\u586B\u5199\u5B8C\u6574\u63D0\u793A\u8BCD", "en": "Complete the prompt using the current template" },
  "promptsMustNotStartOrEndWithWhitespace": { "zh": "\u63D0\u793A\u8BCD\u9996\u5C3E\u4E0D\u80FD\u6709\u7A7A\u767D", "en": "Prompts must not start or end with whitespace" },
  "keepTheFullTemplateOutlineFiveGlobalSections": { "zh": "\u4FDD\u7559\u5B8C\u6574\u7684\u65B0\u65E7\u6A21\u677F\u76EE\u5F55\uFF1A\u4E94\u4E2A\u5168\u5C40\u680F\u76EE\u53CA\u8FDE\u7EED\u955C\u5934\uFF1B\u6BCF\u955C\u586B\u5199\u5149\u5B66\u3001\u6784\u56FE\u3001\u8FD0\u955C\u3001\u8D77\u843D\u5E45\u3001\u52A8\u4F5C\u8868\u6F14\u3001\u58F0\u97F3\u4E0E\u7167\u660E\uFF0C\u660E\u786E\u524D\u666F\u3001\u4E2D\u95F4\u5C42\u548C\u80CC\u666F\uFF0C\u786C\u9996\u5E27\u5360\u4F4D\u4EC5\u672C\u7EC4\u9996\u955C", "en": "Keep the full template outline: five global sections and continuous shots. Each shot must cover optics, composition, movement, start/end framing, performance, sound, and lighting, including foreground, middle ground, and background. Hard first-frame placeholders apply only to the first shot in a group" },
  "crossUnitChineseReferences": { "zh": "\u8DE8\u5355\u5143\u4E2D\u6587\u6307\u4EE3", "en": "Cross-unit Chinese references" },
  "crossUnitEnglishReferences": { "zh": "\u8DE8\u5355\u5143\u82F1\u6587\u6307\u4EE3", "en": "Cross-unit English references" },
  "everyGenerationUnitMustBeSelfContainedAnd": { "zh": "\u6BCF\u4E2A\u751F\u6210\u5355\u5143\u5FC5\u987B\u662F\u65E0\u4E0A\u4E0B\u6587\u3001\u81EA\u5305\u542B\u7684\u5BC6\u5C01\u6587\u6863\uFF1B\u4E0D\u5F97\u5F15\u7528\u6A21\u578B\u770B\u4E0D\u5230\u7684\u4E0A\u6BB5/\u524D\u955C\uFF1A{{value1}}", "en": "Every generation unit must be self-contained and must not refer to unseen earlier sections or shots: {{value1}}" },
  "actualDurationSecondsTargetSecondsPreserveTheComplete": { "zh": "\u5B9E\u9645 {{value1}} \u79D2\uFF0C\u76EE\u6807 {{value2}} \u79D2\uFF1B\u4FDD\u7559\u5B8C\u6574\u5267\u60C5\u5E76\u63D0\u9192\u5DEE\u5F02\u3002", "en": "Actual duration {{value1}} seconds; target {{value2}} seconds. Preserve the complete story and flag the difference." },
  "theGenerationBoundaryCutsOffSCompleteDialogue": { "zh": "\u751F\u6210\u8FB9\u754C\u622A\u65AD {{value1}} \u7684\u5B8C\u6574\u5BF9\u767D\u6216\u4E0D\u53EF\u4E2D\u65AD\u8868\u6F14\uFF1B\u524D\u79FB\u5B89\u5168\u70B9\uFF0C\u4E0D\u5F97\u5220\u51CF\u3001\u52A0\u901F\u6216\u91CD\u6F14", "en": "The generation boundary cuts off {{value1}}\u2019s complete dialogue or uninterrupted performance. Move it to an earlier safe point; do not omit, accelerate, or repeat content" },
  "preserveAllDialogueAndRepetitionsVerbatimInThe": { "zh": "\u58F0\u97F3\u6BB5\u987B\u9010\u5B57\u4FDD\u7559\u6B64\u65F6\u95F4\u533A\u95F4\u7684\u5168\u90E8\u5BF9\u767D\u53CA\u91CD\u590D\u6B21\u6570\uFF1A{{value1}}", "en": "Preserve all dialogue and repetitions verbatim in the audio section for this interval: {{value1}}" },
  "couldNotReadClientStatus": { "zh": "\u8BFB\u53D6\u5BA2\u6237\u7AEF\u72B6\u6001\u5931\u8D25", "en": "Could not read client status" },
  "checkApiConfigurationAndEnabledModelsInThe": { "zh": "\u8BF7\u5728\u4E3B\u7A0B\u5E8F\u4E2D\u68C0\u67E5 API \u914D\u7F6E\u548C\u6A21\u578B\u542F\u7528\u72B6\u6001", "en": "Check API configuration and enabled models in the main app" },
  "addToCurrentCanvas": { "zh": "\u6DFB\u52A0\u5230\u5F53\u524D\u753B\u5E03", "en": "Add to current canvas" },
  "aspectRatio": { "zh": "\u6BD4\u4F8B", "en": "Aspect ratio" },
  "chooseACommonAspectRatioOrEnterWidth": { "zh": "\u70B9\u51FB\u9009\u62E9\u5E38\u7528\u6BD4\u4F8B\uFF1B\u4E5F\u53EF\u81EA\u5B9A\u4E49\u5BBD:\u9AD8\uFF0C\u4F8B\u5982 7:4\u3002", "en": "Choose a common aspect ratio or enter width:height, such as 7:4." },
  "style": { "zh": "\u98CE\u683C", "en": "Style" },
  "autoUsesTheDefaultStyleRawReducesAutomatic": { "zh": "\u81EA\u52A8\uFF1A\u6CBF\u7528\u9ED8\u8BA4\u98CE\u683C\u3002raw\uFF1A\u51CF\u5C11\u6A21\u578B\u81EA\u52A8\u7F8E\u5316\uFF0C\u66F4\u8D34\u8FD1\u63D0\u793A\u8BCD\u3002", "en": "Auto uses the default style. raw reduces automatic embellishment and follows the prompt more closely." },
  "stylization": { "zh": "\u98CE\u683C\u5316", "en": "Stylization" },
  "higherValuesIncreaseTheModelSArtisticStyling": { "zh": "\u8D8A\u9AD8\uFF0C\u6A21\u578B\u7684\u827A\u672F\u98CE\u683C\u8D8A\u660E\u663E\u3002", "en": "Higher values increase the model\u2019s artistic styling." },
  "variation": { "zh": "\u53D8\u5316\u7A0B\u5EA6", "en": "Variation" },
  "higherValuesIncreaseDifferencesAmongTheFourImages": { "zh": "\u8D8A\u9AD8\uFF0C\u540C\u7EC4\u56DB\u5F20\u56FE\u4E4B\u95F4\u7684\u5DEE\u5F02\u8D8A\u5927\u3002", "en": "Higher values increase differences among the four images." },
  "weirdness": { "zh": "\u5947\u5F02\u7A0B\u5EA6", "en": "Weirdness" },
  "higherValuesProduceMoreUnusualCompositionsAndDetails": { "zh": "\u8D8A\u9AD8\uFF0C\u753B\u9762\u8D8A\u5BB9\u6613\u51FA\u73B0\u4E0D\u5BFB\u5E38\u7684\u6784\u56FE\u548C\u7EC6\u8282\u3002", "en": "Higher values produce more unusual compositions and details." },
  "seed": { "zh": "\u79CD\u5B50", "en": "Seed" },
  "aFixedSeedReusesInitialNoiseButDoes": { "zh": "\u56FA\u5B9A\u79CD\u5B50\u53EF\u590D\u7528\u521D\u59CB\u566A\u58F0\uFF0C\u4E0D\u4FDD\u8BC1\u5B8C\u5168\u76F8\u540C\u7684\u56FE\u7247\u3002Turbo \u6A21\u5F0F\u4E0B\u9501\u5B9A\u79CD\u5B50\u4E0D\u53EF\u9760\u3002", "en": "A fixed seed reuses initial noise but does not guarantee identical images. Seed locking is unreliable in Turbo mode." },
  "excludeContent": { "zh": "\u6392\u9664\u5185\u5BB9", "en": "Exclude content" },
  "enterContentToExcludeOrLeaveBlank": { "zh": "\u586B\u5199\u4E0D\u5E0C\u671B\u753B\u9762\u51FA\u73B0\u7684\u5185\u5BB9\uFF1B\u4E0D\u9700\u8981\u65F6\u7559\u7A7A\u3002", "en": "Enter content to exclude, or leave blank." },
  "seamlessTiling": { "zh": "\u65E0\u7F1D\u5E73\u94FA", "en": "Seamless tiling" },
  "imageReferenceWeight": { "zh": "\u53C2\u8003\u56FE\u6743\u91CD", "en": "Image reference weight" },
  "appliesOnlyWithReferenceImagesHigherValuesIncrease": { "zh": "\u4EC5\u5E26\u53C2\u8003\u56FE\u65F6\u6709\u610F\u4E49\uFF1B\u8D8A\u9AD8\uFF0C\u7ED3\u679C\u8D8A\u53D7\u53C2\u8003\u56FE\u5F71\u54CD\u3002", "en": "Applies only with reference images. Higher values increase their influence." },
  "providerDefault": { "zh": "\u670D\u52A1\u5546\u9ED8\u8BA4", "en": "Provider default" },
  "required": { "zh": "\u5FC5\u586B", "en": "Required" },
  "clipshotNinePanelStoryboardsAndTimelineShotLists": { "zh": "Clipshot \u4E5D\u5BAB\u683C\u5236\u4F5C\u5206\u955C\u4E0E\u65F6\u95F4\u7EBF\u955C\u5934\u8868", "en": "Clipshot nine-panel storyboards and timeline shot lists" },
  "selectALoraCoverImage": { "zh": "\u9009\u62E9 LoRA \u5C01\u9762\u56FE\u7247", "en": "Select a LoRA cover image" },
  "cThinkAiIsNotRunning": { "zh": "C-Think AI \u5C1A\u672A\u542F\u52A8", "en": "C-Think AI is not running" },
  "cThinkAiFolderSet": { "zh": "C-Think AI \u76EE\u5F55\u5DF2\u8BBE\u7F6E", "en": "C-Think AI folder set" },
  "cThinkAiStarted": { "zh": "C-Think AI \u5DF2\u542F\u52A8", "en": "C-Think AI started" },
  "cThinkAiStartupTimedOut": { "zh": "C-Think AI \u542F\u52A8\u8D85\u65F6", "en": "C-Think AI startup timed out" },
  "creatingTheCThinkAiProcess": { "zh": "\u6B63\u5728\u521B\u5EFA C-Think AI \u8FDB\u7A0B\u2026", "en": "Creating the C-Think AI process\u2026" },
  "cThinkAiFailedToStart": { "zh": "C-Think AI \u542F\u52A8\u5931\u8D25", "en": "C-Think AI failed to start" },
  "stoppingCThinkAi": { "zh": "\u6B63\u5728\u505C\u6B62 C-Think AI\u2026", "en": "Stopping C-Think AI\u2026" },
  "cThinkAiStopped": { "zh": "C-Think AI \u5DF2\u505C\u6B62", "en": "C-Think AI stopped" },
  "couldNotStopCThinkAi": { "zh": "C-Think AI \u505C\u6B62\u5931\u8D25", "en": "Could not stop C-Think AI" },
  "selectTheCThinkAiInstallationFolder": { "zh": "\u9009\u62E9 C-Think AI \u5B89\u88C5\u76EE\u5F55", "en": "Select the C-Think AI installation folder" }
};

// electron/i18n/uiWorkbench.ts
var uiWorkbench = {
  "clickToSeekHoldAndDragTheAudio": { "zh": "\u70B9\u51FB\u5B9A\u4F4D\u64AD\u653E\u8FDB\u5EA6\uFF0C\u6309\u4F4F\u62D6\u52A8\u97F3\u9891\u5757", "en": "Click to seek; hold and drag the audio block" },
  "playbackProgress": { "zh": "{{value1}} \u64AD\u653E\u8FDB\u5EA6", "en": "{{value1}} playback progress" },
  "volumeWaveform": { "zh": "{{value1}} \u97F3\u91CF\u6CE2\u5F62", "en": "{{value1}} volume waveform" },
  "unmute": { "zh": "\u53D6\u6D88\u9759\u97F3", "en": "Unmute" },
  "mute": { "zh": "\u9759\u97F3", "en": "Mute" },
  "preview": { "zh": "\u9884\u89C8 {{value1}}", "en": "Preview {{value1}}" },
  "audio2": { "zh": "\u97F3\u9891 {{value1}}", "en": "Audio {{value1}}" },
  "couldNotReadTheAudioFile": { "zh": "\u65E0\u6CD5\u8BFB\u53D6\u58F0\u97F3\u6587\u4EF6", "en": "Could not read the audio file" },
  "loadingWaveform": { "zh": "\u6B63\u5728\u8BFB\u53D6\u6CE2\u5F62\u2026", "en": "Loading waveform\u2026" },
  "longAudioUseTheSeekBar": { "zh": "\u957F\u97F3\u9891 \xB7 \u4F7F\u7528\u8FDB\u5EA6\u6761\u64AD\u653E", "en": "Long audio \xB7 Use the seek bar" },
  "waveformUnavailablePlaybackStillAvailable": { "zh": "\u6CE2\u5F62\u4E0D\u53EF\u7528 \xB7 \u4ECD\u53EF\u64AD\u653E", "en": "Waveform unavailable \xB7 Playback still available" },
  "openCThinkAi": { "zh": "\u6253\u5F00 C-Think AI", "en": "Open C-Think AI" },
  "cThinkAi": { "zh": "C-Think AI", "en": "C-Think AI" },
  "cThinkAiOpenStandaloneWorkspace": { "zh": "C-Think AI \xB7 \u6253\u5F00\u72EC\u7ACB\u5DE5\u4F5C\u53F0", "en": "C-Think AI \xB7 Open standalone workspace" },
  "theDirectorNeedsYourChoice": { "zh": "\u5BFC\u6F14\u9700\u8981\u4F60\u9009\u62E9", "en": "The director needs your choice" },
  "theDirectorNeedsYourChoice2": { "zh": "The director needs your choice", "en": "The director needs your choice" },
  "availableEnterLocation": { "zh": "\u5DF2\u6709\uFF0C\u586B\u5199\u4F4D\u7F6E", "en": "Available \u2014 enter location" },
  "availableEnterLocation2": { "zh": "Available \u2014 enter location", "en": "Available \u2014 enter location" },
  "notAvailable": { "zh": "\u6CA1\u6709", "en": "Not available" },
  "notAvailable2": { "zh": "Not available", "en": "Not available" },
  "skipThisStep": { "zh": "\u8DF3\u8FC7\u8FD9\u4E2A\u73AF\u8282", "en": "Skip this step" },
  "skipThisStep2": { "zh": "Skip this step", "en": "Skip this step" },
  "fileOrFolderLocation": { "zh": "\u6587\u4EF6\u6216\u76EE\u5F55\u4F4D\u7F6E", "en": "File or folder location" },
  "fileOrFolderLocation2": { "zh": "File or folder location", "en": "File or folder location" },
  "pasteAFileOrFolderPath": { "zh": "\u7C98\u8D34\u6587\u4EF6\u6216\u76EE\u5F55\u8DEF\u5F84", "en": "Paste a file or folder path" },
  "pasteAFileOrFolderPath2": { "zh": "Paste a file or folder path", "en": "Paste a file or folder path" },
  "continue": { "zh": "\u7EE7\u7EED", "en": "Continue" },
  "continue2": { "zh": "Continue", "en": "Continue" },
  "select": { "zh": "\u9009\u62E9 {{value1}}", "en": "Select {{value1}}" },
  "selected": { "zh": "\u5DF2\u9009", "en": "Selected" },
  "select2": { "zh": "\u9009\u62E9", "en": "Select" },
  "switchToTheAssetSCanvasBeforeDeleting": { "zh": "\u8BF7\u5207\u6362\u5230\u7D20\u6750\u6240\u5728\u753B\u5E03\u540E\u5220\u9664\uFF0C\u907F\u514D\u8BEF\u5220\u5176\u4ED6\u753B\u5E03\u6B63\u5728\u4F7F\u7528\u7684\u6587\u4EF6\u3002", "en": "Switch to the asset\u2019s canvas before deleting it, to avoid removing files used by another canvas." },
  "couldNotSaveAudioClassification": { "zh": "\u58F0\u97F3\u5206\u7C7B\u4FDD\u5B58\u5931\u8D25", "en": "Could not save audio classification" },
  "couldNotSaveAudioClassificationCheckTheProject": { "zh": "\u58F0\u97F3\u5206\u7C7B\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u9879\u76EE\u6587\u4EF6\u5939\u3002", "en": "Could not save audio classification. Check the project folder." },
  "auto": { "zh": "\u81EA\u52A8", "en": "Auto" },
  "randomize": { "zh": "\u968F\u673A\u7EC4\u5408", "en": "Randomize" },
  "whenUnlockedTheAvatarFollowsNameChanges": { "zh": "\u89E3\u9501\u540E\uFF0C\u5934\u50CF\u4F1A\u8DDF\u968F\u540D\u79F0\u53D8\u5316", "en": "When unlocked, the avatar follows name changes" },
  "whenLockedNameChangesDoNotAffectThe": { "zh": "\u9501\u5B9A\u540E\uFF0C\u4FEE\u6539\u540D\u79F0\u4E0D\u4F1A\u6539\u53D8\u5934\u50CF", "en": "When locked, name changes do not affect the avatar" },
  "unlock": { "zh": "\u89E3\u9501", "en": "Unlock" },
  "lockAvatar": { "zh": "\u9501\u5B9A\u5934\u50CF", "en": "Lock avatar" },
  "avatarLockedNameChangesWillNotAffectIt": { "zh": "\u5934\u50CF\u5DF2\u9501\u5B9A\uFF0C\u4FEE\u6539\u540D\u79F0\u4E0D\u4F1A\u6539\u53D8\u3002", "en": "Avatar locked; name changes will not affect it." },
  "theAvatarFollowsNameChanges": { "zh": "\u5934\u50CF\u4F1A\u8DDF\u968F\u540D\u79F0\u53D8\u5316\u3002", "en": "The avatar follows name changes." },
  "classicShapes": { "zh": "\u7ECF\u5178\u5F62\u72B6", "en": "Classic shapes" },
  "hermesGeneratedAvatar": { "zh": "Hermes \u81EA\u52A8\u7EC4\u5408\u5934\u50CF", "en": "Hermes generated avatar" },
  "chooseImage": { "zh": "\u9009\u62E9\u56FE\u7247", "en": "Choose image" },
  "describeAnAvatarOrLeaveBlankToGenerate": { "zh": "\u63CF\u8FF0\u5934\u50CF\uFF1B\u7559\u7A7A\u5219\u6309\u540D\u79F0\u81EA\u52A8\u751F\u6210", "en": "Describe an avatar, or leave blank to generate from the name" },
  "generating": { "zh": "\u751F\u6210\u4E2D\u2026", "en": "Generating\u2026" },
  "generate": { "zh": "\u751F\u6210", "en": "Generate" },
  "hermesCapabilities": { "zh": "Hermes {{value1}} \u80FD\u529B\u914D\u7F6E", "en": "Hermes {{value1}} capabilities" },
  "startingTheOfficialHermesCapabilitiesPanel": { "zh": "\u6B63\u5728\u542F\u52A8 Hermes \u539F\u7248\u80FD\u529B\u9762\u677F\u2026", "en": "Starting the official Hermes capabilities panel\u2026" },
  "newBot": { "zh": "\u65B0\u5EFA BOT", "en": "New BOT" },
  "aHermesTeammateWithIndependentMemoryRealSkills": { "zh": "\u62E5\u6709\u72EC\u7ACB\u8BB0\u5FC6\u3001\u771F\u5B9E Skills \u4E0E\u4F1A\u8BDD\u7684 Hermes \u961F\u53CB\u3002", "en": "A Hermes teammate with independent memory, real Skills, and sessions." },
  "name": { "zh": "\u540D\u79F0", "en": "Name" },
  "title": { "zh": "\u5934\u8854", "en": "Title" },
  "description": { "zh": "\u7B80\u4ECB", "en": "Description" },
  "advancedSettings": { "zh": "\u9AD8\u7EA7\u8BBE\u7F6E", "en": "Advanced settings" },
  "cloneProfile": { "zh": "\u514B\u9686 Profile", "en": "Clone Profile" },
  "mainProfileDefault": { "zh": "\u4E3B Profile\uFF08\u9ED8\u8BA4\uFF09", "en": "Main Profile (default)" },
  "noneBlank": { "zh": "\u65E0\uFF08\u7A7A\u767D\uFF09", "en": "None (blank)" },
  "provider": { "zh": "Provider", "en": "Provider" },
  "model": { "zh": "Model", "en": "Model" },
  "theOfficialHermesCapabilitiesPanelOpensAfterCreation": { "zh": "\u521B\u5EFA\u540E\u5C06\u7ACB\u5373\u6253\u5F00 Hermes \u539F\u7248 Capabilities \u9762\u677F\uFF1B\u6280\u80FD\u3001\u5DE5\u5177\u96C6\u548C MCP \u90FD\u76F4\u63A5\u8BFB\u53D6\u5E76\u5199\u5165\u8FD9\u4E2A BOT \u7684\u771F\u5B9E Profile\u3002", "en": "The official Hermes Capabilities panel opens after creation. Skills, toolsets, and MCP read and write this BOT\u2019s actual Profile." },
  "soulMdLeaveBlankToGenerateAPersona": { "zh": "SOUL.md\uFF08\u7559\u7A7A\u5219\u81EA\u52A8\u751F\u6210\u4EBA\u683C\uFF09", "en": "SOUL.md (leave blank to generate a persona)" },
  "shareAccountsAndKeysWithTheMainProfile": { "zh": "\u4E0E\u4E3B Profile \u5171\u4EAB\u8D26\u53F7\u4E0E\u5BC6\u94A5", "en": "Share accounts and keys with the main Profile" },
  "createAnEmptyProfileWithoutBundledSkills": { "zh": "\u521B\u5EFA\u7A7A Profile\uFF08\u4E0D\u5B89\u88C5\u5185\u7F6E Skills\uFF09", "en": "Create an empty Profile (without bundled Skills)" },
  "cancel": { "zh": "\u53D6\u6D88", "en": "Cancel" },
  "creatingTheProfile": { "zh": "\u6B63\u5728\u521B\u5EFA\u771F\u5B9E Profile\u2026", "en": "Creating the Profile\u2026" },
  "createBot": { "zh": "\u521B\u5EFA BOT", "en": "Create BOT" },
  "editProfile": { "zh": "\u7F16\u8F91 Profile", "en": "Edit Profile" },
  "soulMd": { "zh": "SOUL.md", "en": "SOUL.md" },
  "save": { "zh": "\u4FDD\u5B58", "en": "Save" },
  "hideHiddenBots": { "zh": "\u9690\u85CF\u5DF2\u9690\u85CF\u7684 BOT", "en": "Hide hidden BOTs" },
  "showHiddenBots": { "zh": "\u663E\u793A\u5DF2\u9690\u85CF\u7684 BOT", "en": "Show hidden BOTs" },
  "restoringChatHistory": { "zh": "\u6B63\u5728\u6062\u590D\u804A\u5929\u8BB0\u5F55\u2026", "en": "Restoring chat history\u2026" },
  "retrySavingOrRestoring": { "zh": "\u91CD\u8BD5\u4FDD\u5B58\u6216\u6062\u590D", "en": "Retry saving or restoring" },
  "unpin": { "zh": "\u53D6\u6D88\u7F6E\u9876", "en": "Unpin" },
  "pin": { "zh": "\u7F6E\u9876", "en": "Pin" },
  "unhide": { "zh": "\u53D6\u6D88\u9690\u85CF", "en": "Unhide" },
  "hideBot": { "zh": "\u9690\u85CF BOT", "en": "Hide BOT" },
  "sessions": { "zh": "\u4F1A\u8BDD", "en": "Sessions" },
  "manageGroups": { "zh": "\u7BA1\u7406\u7FA4\u7EC4\u2026", "en": "Manage groups\u2026" },
  "copy": { "zh": "\u590D\u5236", "en": "Copy" },
  "startANewSessionWithThisBot": { "zh": "\u4E0E\u6B64 BOT \u65B0\u5EFA\u4F1A\u8BDD", "en": "Start a new session with this BOT" },
  "permanentlyDeleteAndItsHermesProfile": { "zh": "\u786E\u5B9A\u6C38\u4E45\u5220\u9664\u201C{{value1}}\u201D\u53CA\u5176 Hermes Profile\uFF1F", "en": "Permanently delete \u201C{{value1}}\u201D and its Hermes Profile?" },
  "delete": { "zh": "\u5220\u9664", "en": "Delete" },
  "sessionsInThisProject": { "zh": "\xB7 \u5F53\u524D\u9879\u76EE\u7684\u4F1A\u8BDD", "en": "\xB7 Sessions in this project" },
  "continueThisSession": { "zh": "\u7EE7\u7EED\u6B64\u4F1A\u8BDD", "en": "Continue this session" },
  "loadingSessions": { "zh": "\u6B63\u5728\u8BFB\u53D6\u4F1A\u8BDD\u2026", "en": "Loading sessions\u2026" },
  "noPreviousSessionsInThisProject": { "zh": "\u5F53\u524D\u9879\u76EE\u6682\u65E0\u5386\u53F2\u4F1A\u8BDD", "en": "No previous sessions in this project" },
  "newSession": { "zh": "\u65B0\u5EFA\u4F1A\u8BDD", "en": "New session" },
  "manage": { "zh": "\u7BA1\u7406", "en": "Manage" },
  "groups": { "zh": "\u7684\u7FA4\u7EC4", "en": " groups" },
  "noGroupsYet": { "zh": "\u8FD8\u6CA1\u6709\u7FA4\u7EC4", "en": "No groups yet" },
  "newGroup": { "zh": "\u65B0\u5EFA\u7FA4\u7EC4", "en": "New group" },
  "refreshListsAndSessionsWhilePreservingDraftsAttachments": { "zh": "\u5237\u65B0\u5217\u8868\u548C\u4F1A\u8BDD\uFF0C\u4FDD\u7559\u8349\u7A3F\u3001\u9644\u4EF6\u548C\u6392\u961F\u6D88\u606F", "en": "Refresh lists and sessions while preserving drafts, attachments, and queued messages" },
  "refreshBotPage": { "zh": "\u5237\u65B0 BOT \u9875\u9762", "en": "Refresh BOT page" },
  "refreshing": { "zh": "\u6B63\u5728\u5237\u65B0\u2026", "en": "Refreshing\u2026" },
  "creationBotChat": { "zh": "\u521B\u4F5C\u533A BOT \u5BF9\u8BDD", "en": "Creation BOT chat" },
  "officialHermesBotsAndGroupChats": { "zh": "Hermes \u5B98\u65B9 Bots \u4E0E\u7FA4\u804A", "en": "Official Hermes Bots and group chats" },
  "connectingToHermesBots": { "zh": "\u6B63\u5728\u8FDE\u63A5 Hermes Bots...", "en": "Connecting to Hermes Bots\u2026" },
  "hermesRequestsConfirmationToProceed": { "zh": "Hermes \u8BF7\u6C42\u6267\u884C\u786E\u8BA4", "en": "Hermes requests confirmation to proceed" },
  "allowOnce": { "zh": "\u5141\u8BB8\u8FD9\u4E00\u6B21", "en": "Allow once" },
  "aiCreationArea": { "zh": "AI \u521B\u4F5C\u533A", "en": "AI creation area" },
  "previousCreationChats": { "zh": "\u6B64\u524D\u521B\u4F5C\u533A\u804A\u5929\u8BB0\u5F55", "en": "Previous creation chats" },
  "shrinkConversation": { "zh": "\u7F29\u5C0F\u5BF9\u8BDD", "en": "Shrink conversation" },
  "expandConversation": { "zh": "\u653E\u5927\u5BF9\u8BDD", "en": "Expand conversation" },
  "collapseAiCreationPanel": { "zh": "\u6536\u8D77 AI \u521B\u4F5C\u533A", "en": "Collapse AI creation panel" },
  "theSelectedDiscussionWillBeAttachedToYour": { "zh": "\u4E0B\u6761\u6D88\u606F\u5C06\u9644\u4E0A\u9009\u4E2D\u7684\u5386\u53F2\u8BA8\u8BBA", "en": "The selected discussion will be attached to your next message" },
  "removeReference": { "zh": "\u53D6\u6D88\u5F15\u7528", "en": "Remove reference" },
  "selectAPreviousCreationSession": { "zh": "\u9009\u62E9\u6B64\u524D\u521B\u4F5C\u533A\u4F1A\u8BDD", "en": "Select a previous creation session" },
  "referenceThisDiscussion": { "zh": "\u5F15\u7528\u8FD9\u6BB5\u8BA8\u8BBA", "en": "Reference this discussion" },
  "returnToBotChat": { "zh": "\u8FD4\u56DE BOT \u5BF9\u8BDD", "en": "Return to BOT chat" },
  "thisProjectHasNoPreviousCreationChatsCurrent": { "zh": "\u672C\u9879\u76EE\u6CA1\u6709\u6B64\u524D\u7684\u521B\u4F5C\u533A\u804A\u5929\u8BB0\u5F55\u3002\u5F53\u524D\u804A\u5929\u4FDD\u5B58\u5728\u540C\u4E00\u9879\u76EE\u7684 BOT \u4F1A\u8BDD\u4E2D\u3002", "en": "This project has no previous creation chats. Current chats are saved in this project\u2019s BOT sessions." },
  "currentPrompt": { "zh": "\u5F53\u524D\u63D0\u793A\u8BCD {{value1}} \xB7 {{value2}}", "en": "Current prompt {{value1}} \xB7 {{value2}}" },
  "fullScript": { "zh": "\u5168\u6587", "en": "Full script" },
  "restoreOnlyDeletedDirectorNodesOrEmptyPrompts": { "zh": "\u53EA\u8865\u56DE\u88AB\u5220\u9664\u7684\u5BFC\u6F14\u8282\u70B9\u6216\u7A7A\u63D0\u793A\u8BCD\uFF0C\u4E0D\u8986\u76D6\u73B0\u6709\u5185\u5BB9", "en": "Restore only deleted director nodes or empty prompts; preserve existing content" },
  "theDirectorResultLacksACompleteCanvasDelivery": { "zh": "\u5BFC\u6F14\u7ED3\u679C\u7F3A\u5C11\u5B8C\u6574\u753B\u5E03\u4EA4\u4ED8\uFF0C\u65E0\u6CD5\u843D\u753B\u5E03", "en": "The director result lacks a complete canvas delivery and cannot be added" },
  "assetGroupsMustBeCharacterSceneOrProp": { "zh": "\u8D44\u4EA7\u7EC4\u7C7B\u578B\u987B\u4E3A\u4EBA\u7269\u3001\u573A\u666F\u6216\u9053\u5177\uFF08character\u3001scene\u3001prop\uFF09", "en": "Asset groups must be character, scene, or prop" },
  "assetSourcesMustBeNonemptyArraysOfUnique": { "zh": "\u8D44\u4EA7\u6765\u6E90\u987B\u4E3A\u975E\u7A7A\u4E14\u4E0D\u91CD\u590D\u7684\u8BED\u5883\u6216\u955C\u5934\u6807\u8BC6\u6570\u7EC4", "en": "Asset sources must be nonempty arrays of unique context or shot identifiers" },
  "assetNodesMustBeObjects": { "zh": "\u8D44\u4EA7\u8282\u70B9\u987B\u4E3A\u5BF9\u8C61", "en": "Asset nodes must be objects" },
  "assetNodeIsMissing": { "zh": "\u8D44\u4EA7\u8282\u70B9\u7F3A\u5C11 {{value1}}", "en": "Asset node is missing {{value1}}" },
  "assetHasAnInvalidReferenceUseActualassetnameWith": { "zh": "\u8D44\u4EA7\u201C{{value1}}\u201D\u7684\u5F15\u7528\u540D\u65E0\u6548\uFF1A{{value2}}\uFF1B\u4F7F\u7528 @\u771F\u5B9E\u8D44\u4EA7\u540D\uFF0C\u4E0D\u542B\u7A7A\u767D\u3001\u5192\u53F7\u6216\u989D\u5916 @", "en": "Asset \u201C{{value1}}\u201D has an invalid reference: {{value2}}. Use @ActualAssetName with no whitespace, colons, or extra @ symbols" },
  "assetReferenceMustMatchItsTitleExpectedReceived": { "zh": "\u8D44\u4EA7\u5F15\u7528\u987B\u4E0E\u6807\u9898\u4E00\u81F4\uFF1A\u5E94\u4E3A @{{value1}}\uFF0C\u5B9E\u9645\u4E3A {{value2}}", "en": "Asset reference must match its title: expected @{{value1}}, received {{value2}}" },
  "assetGroupIsMissing": { "zh": "\u8D44\u4EA7\u7EC4\u7F3A\u5C11 {{value1}}", "en": "Asset group is missing {{value1}}" },
  "anAssetGroupMustIncludeAtLeastOne": { "zh": "\u8D44\u4EA7\u7EC4\u987B\u5305\u542B\u81F3\u5C11\u4E00\u4E2A\u56FE\u7247\u63D0\u793A\u8BCD\u8282\u70B9", "en": "An asset group must include at least one image prompt node" },
  "artHandoffIsIncompleteAndCannotBeAdded": { "zh": "\u7F8E\u672F\u4EA4\u63A5\u5C1A\u672A\u5B8C\u6210\uFF0C\u4E0D\u80FD\u843D\u753B\u5E03", "en": "Art handoff is incomplete and cannot be added to the canvas" },
  "artResultsRequireNonemptyAssetGroupsCompletionSummaries": { "zh": "\u7F8E\u672F\u7ED3\u679C\u7F3A\u5C11\u975E\u7A7A\u8D44\u4EA7\u7EC4\uFF0C\u5B8C\u6210\u6458\u8981\u4E0D\u80FD\u66FF\u4EE3\u56FE\u7247\u8282\u70B9", "en": "Art results require nonempty asset groups; completion summaries cannot replace image nodes" },
  "duplicateAssetGroupIdentifier": { "zh": "\u8D44\u4EA7\u5206\u7EC4\u6807\u8BC6\u91CD\u590D\uFF1A{{value1}}", "en": "Duplicate asset group identifier: {{value1}}" },
  "duplicateAssetReference": { "zh": "\u8D44\u4EA7\u5F15\u7528\u540D\u91CD\u590D\uFF1A{{value1}}", "en": "Duplicate asset reference: {{value1}}" },
  "duplicateAssetIdentifier": { "zh": "\u8D44\u4EA7\u6807\u8BC6\u91CD\u590D\uFF1A{{value1}}", "en": "Duplicate asset identifier: {{value1}}" },
  "theArtAssetResultIsNotCompleteParseable": { "zh": "\u7F8E\u672F\u8D44\u4EA7\u7ED3\u679C\u4E0D\u662F\u53EF\u89E3\u6790\u7684\u5B8C\u6574 JSON\uFF0C\u5C1A\u672A\u843D\u753B\u5E03", "en": "The art asset result is not complete, parseable JSON and has not been added to the canvas" },
  "promptsDeliveredLatestContentPreservedDifferencesForReview": { "zh": "\u63D0\u793A\u8BCD\u5DF2\u4EA4\u4ED8\uFF0C\u4FDD\u7559\u6700\u65B0\u5185\u5BB9\uFF1B\u6709{{value1}}\u9879\u5DEE\u5F02\u4F9B\u590D\u6838\uFF1A{{value2}}{{value3}}", "en": "Prompts delivered; latest content preserved. {{value1}} differences for review: {{value2}}{{value3}}" },
  "retryAddingToCanvas": { "zh": "\u91CD\u8BD5\u843D\u753B\u5E03", "en": "Retry adding to canvas" },
  "connectSelectedOutputs": { "zh": "\u6279\u91CF\u8F93\u51FA\u8FDE\u7EBF", "en": "Connect selected outputs" },
  "connectSelectedInputs": { "zh": "\u6279\u91CF\u8F93\u5165\u8FDE\u7EBF", "en": "Connect selected inputs" },
  "dragToConnectTheSelectedNodesToA": { "zh": "\u62D6\u52A8\uFF0C\u5C06\u6240\u9009\u8282\u70B9\u8FDE\u63A5\u5230\u76EE\u6807", "en": "Drag to connect the selected nodes to a target" },
  "dragToConnectASourceToTheSelected": { "zh": "\u62D6\u52A8\uFF0C\u5C06\u6765\u6E90\u8FDE\u63A5\u5230\u6240\u9009\u8282\u70B9", "en": "Drag to connect a source to the selected nodes" },
  "depthVideo": { "zh": "\u6DF1\u5EA6\u89C6\u9891", "en": "Depth video" },
  "group8IsolatedDragComparisonDiagnosticTest": { "zh": "\u7B2C\u516B\u7EC4 \xB7 \u72EC\u7ACB\u62D6\u52A8\u5BF9\u7167\uFF08\u5F52\u56E0\u7248 \xB7 \u4E34\u65F6\u6D4B\u8BD5\uFF09", "en": "Group 8 \xB7 Isolated drag comparison (diagnostic test)" },
  "theseAreJavascriptSchedulingMetricsNotActualScreen": { "zh": "\u8FD9\u4E9B\u662F JS \u8C03\u5EA6\u6307\u6807\uFF0C\u4E0D\u7B49\u4E8E\u5B9E\u9645\u5C4F\u5E55\u5448\u73B0\u5EF6\u8FDF\u3002", "en": "These are JavaScript scheduling metrics, not actual screen presentation latency." },
  "dragMeIsolatedBlock": { "zh": "\u62D6\u6211\uFF1A\u72EC\u7ACB\u65B9\u5757", "en": "Drag me: isolated block" },
  "bypassesCanvasAndNodeStorage": { "zh": "\u4E0D\u7ECF\u8FC7\u753B\u5E03\u548C\u8282\u70B9\u5B58\u50A8", "en": "Bypasses canvas and node storage" },
  "allAudio": { "zh": "\u5168\u90E8\u58F0\u97F3", "en": "All audio" },
  "music": { "zh": "\u97F3\u4E50", "en": "Music" },
  "soundEffect": { "zh": "\u97F3\u6548", "en": "Sound effect" },
  "unclassified": { "zh": "\u672A\u5206\u7C7B", "en": "Unclassified" },
  "canvas": { "zh": "{{value1}}\u753B\u5E03", "en": "{{value1}} canvas" },
  "items": { "zh": "\u9879", "en": "items" },
  "loading": { "zh": " \xB7 \u52A0\u8F7D\u4E2D", "en": "\xB7 Loading" },
  "contentType": { "zh": "{{value1}}\u5185\u5BB9\u7C7B\u578B", "en": "{{value1}} content type" },
  "image": { "zh": "\u56FE\u7247", "en": "Image" },
  "video": { "zh": "\u89C6\u9891", "en": "Video" },
  "editOnTheMainCanvasHistoricalImagesWill": { "zh": "\u5728\u4E3B\u753B\u5E03\u7F16\u8F91\uFF1B\u5386\u53F2\u56FE\u7247\u4F1A\u521B\u5EFA\u526F\u672C", "en": "Edit on the main canvas; historical images will be copied" },
  "editImage": { "zh": "\u7F16\u8F91\u56FE\u7247 {{value1}}", "en": "Edit image {{value1}}" },
  "edit": { "zh": "\u7F16\u8F91", "en": "Edit" },
  "preview2": { "zh": "\u9884\u89C8", "en": "Preview" },
  "loadingProjectAssets": { "zh": "\u6B63\u5728\u8BFB\u53D6\u9879\u76EE\u7D20\u6750\u2026", "en": "Loading project assets\u2026" },
  "noYet": { "zh": "\u6682\u65E0{{value1}}", "en": "No {{value1}} yet" },
  "importedAssetsAndCanvasContentAppearHereIncluding": { "zh": "\u5BFC\u5165\u7684\u7D20\u6750\u548C\u753B\u5E03\u5185\u5BB9\u4F1A\u51FA\u73B0\u5728\u8FD9\u91CC\uFF0C\u672A\u5206\u7C7B\u5185\u5BB9\u4E5F\u4F1A\u4FDD\u7559\u3002", "en": "Imported assets and canvas content appear here, including unclassified items." },
  "completedImagesVideosAndAudioAppearHereAutomatically": { "zh": "\u751F\u6210\u5B8C\u6210\u7684\u56FE\u7247\u3001\u89C6\u9891\u548C\u58F0\u97F3\u4F1A\u81EA\u52A8\u51FA\u73B0\u5728\u8FD9\u91CC\u3002", "en": "Completed images, videos, and audio appear here automatically." },
  "canvasView": { "zh": "\u753B\u5E03\u89C6\u89D2", "en": "Canvas view" },
  "shrink": { "zh": "\u7F29\u5C0F", "en": "Shrink" },
  "zoomIn": { "zh": "\u653E\u5927", "en": "Zoom in" },
  "fitCanvas": { "zh": "\u9002\u5E94\u753B\u5E03", "en": "Fit canvas" },
  "rearrangeCurrentContentByMediaType": { "zh": "\u6309\u5A92\u4F53\u7C7B\u578B\u91CD\u65B0\u6392\u9F50\u5F53\u524D\u5185\u5BB9", "en": "Rearrange current content by media type" },
  "tidyCanvas": { "zh": "\u6574\u7406\u753B\u5E03", "en": "Tidy canvas" },
  "undoPositionChangeCtrlZ": { "zh": "\u64A4\u9500\u4F4D\u7F6E\u8C03\u6574 (Ctrl+Z)", "en": "Undo position change (Ctrl+Z)" },
  "undoPositionChange": { "zh": "\u64A4\u9500\u4F4D\u7F6E\u8C03\u6574", "en": "Undo position change" },
  "redoPositionChangeCtrlShiftZ": { "zh": "\u91CD\u505A\u4F4D\u7F6E\u8C03\u6574 (Ctrl+Shift+Z)", "en": "Redo position change (Ctrl+Shift+Z)" },
  "redoPositionChange": { "zh": "\u91CD\u505A\u4F4D\u7F6E\u8C03\u6574", "en": "Redo position change" },
  "audioCreationCanvas": { "zh": "\u58F0\u97F3\u521B\u4F5C\u753B\u5E03", "en": "Audio creation canvas" },
  "returnToMainCanvas": { "zh": "\u8FD4\u56DE\u4E3B\u753B\u5E03", "en": "Return to main canvas" },
  "couldNotOpenTheFileLocationCheckThat": { "zh": "\u65E0\u6CD5\u6253\u5F00\u6587\u4EF6\u4F4D\u7F6E\uFF0C\u8BF7\u786E\u8BA4\u6587\u4EF6\u4ECD\u5728\u9879\u76EE\u6587\u4EF6\u5939\u4E2D\u3002", "en": "Could not open the file location. Check that the file remains in the project folder." },
  "editOnTheMainCanvasHistoricalImagesWill2": { "zh": "\u5728\u4E3B\u753B\u5E03\u7F16\u8F91\uFF1B\u5386\u53F2\u56FE\u7247\u4F1A\u521B\u5EFA\u526F\u672C\uFF0C\u4FDD\u7559\u539F\u8BB0\u5F55", "en": "Edit on the main canvas; historical images will be copied and the original preserved" },
  "editImage2": { "zh": "\u7F16\u8F91\u56FE\u7247", "en": "Edit image" },
  "showInFileManager": { "zh": "\u5728\u6587\u4EF6\u8D44\u6E90\u7BA1\u7406\u5668\u4E2D\u6253\u5F00", "en": "Show in file manager" },
  "thisFileHasNotBeenSavedLocally": { "zh": "\u6B64\u6587\u4EF6\u5C1A\u672A\u4FDD\u5B58\u5230\u672C\u5730", "en": "This file has not been saved locally" },
  "projectRelativePath": { "zh": "\u9879\u76EE\u5185\u8DEF\u5F84", "en": "Project-relative path" },
  "all": { "zh": "\u5168\u90E8", "en": "All" },
  "audio3": { "zh": "\u58F0\u97F3", "en": "Audio" },
  "preparingYourWorkspace": { "zh": "PREPARING YOUR WORKSPACE", "en": "PREPARING YOUR WORKSPACE" }
};

// electron/i18n/uiCanvas.ts
var uiCanvas = {
  "managedIndependentlyByOxlyc": { "zh": "\u7531 Dopi \u72EC\u7ACB\u7BA1\u7406", "en": "Managed independently by Dopi" },
  "comfyuiV": { "zh": "ComfyUI \xB7 v", "en": "ComfyUI \xB7 v" },
  "installed": { "zh": "\u5DF2\u5B89\u88C5", "en": "Installed" },
  "environmentDetails": { "zh": "\u73AF\u5883\u8BE6\u60C5", "en": "Environment details" },
  "modelFolders": { "zh": "\u6A21\u578B\u76EE\u5F55\uFF1A", "en": "Model folders: " },
  "dataModels": { "zh": "\\data\\models", "en": "\\data\\models" },
  "theServiceKeepsRunningAfterClosingTheEditor": { "zh": "\u5173\u95ED\u7F16\u8F91\u5668\u6216 Dopi \u540E\uFF0C\u670D\u52A1\u4F1A\u7EE7\u7EED\u8FD0\u884C\u3002", "en": "The service keeps running after closing the editor or Dopi." },
  "downloadTheMatchingPythonRuntimeAndDependenciesKeep": { "zh": "\u4E0B\u8F7D\u914D\u5957 Python \u548C\u4F9D\u8D56\uFF0C\u72EC\u7ACB\u4FDD\u5B58\u73AF\u5883\u4E0E\u6570\u636E\u3002", "en": "Download the matching Python runtime and dependencies; keep the environment and data isolated." },
  "runtimeMode": { "zh": "\u8FD0\u884C\u65B9\u5F0F", "en": "Runtime mode" },
  "comfyuiRuntimeMode": { "zh": "ComfyUI \u8FD0\u884C\u65B9\u5F0F", "en": "ComfyUI runtime mode" },
  "recommended": { "zh": "\uFF08\u63A8\u8350\uFF09", "en": "(recommended)" },
  "installationFolder": { "zh": "\u5B89\u88C5\u76EE\u5F55", "en": "Installation folder" },
  "comfyuiInstallationFolder": { "zh": "ComfyUI \u5B89\u88C5\u76EE\u5F55", "en": "ComfyUI installation folder" },
  "chooseFolder": { "zh": "\u9009\u62E9\u76EE\u5F55", "en": "Choose folder" },
  "downloadApproximately": { "zh": "\u4E0B\u8F7D\u7EA6", "en": "Download approximately " },
  "reserve": { "zh": "\u9884\u7559", "en": "Reserve " },
  "gib": { "zh": "GiB", "en": "GiB" },
  "excludesModels": { "zh": "\u4E0D\u542B\u6A21\u578B", "en": "Excludes models" },
  "versionAndDownloadSource": { "zh": "\u7248\u672C\u4E0E\u4E0B\u8F7D\u6765\u6E90", "en": "Version and download source" },
  "minimaxCompatibleBackend": { "zh": "MiniMax \u517C\u5BB9\u540E\u7AEF", "en": "MiniMax-compatible backend" },
  "sourceCdnHailuoaiCom": { "zh": "\u6765\u6E90\uFF1Acdn.hailuoai.com", "en": "Source: cdn.hailuoai.com" },
  "python31215": { "zh": "Python 3.12.15 \xB7", "en": "Python 3.12.15 \xB7" },
  "githubAstral": { "zh": "\xB7 GitHub / Astral", "en": "\xB7 GitHub / Astral" },
  "minimaxCloudOnlyNodesStillRequireItsAccount": { "zh": "MiniMax \u4E13\u5C5E\u4E91\u8282\u70B9\u4ECD\u9700\u5176\u8D26\u53F7\u670D\u52A1\u3002", "en": "MiniMax cloud-only nodes still require its account services." },
  "automaticInstallationCurrentlySupportsWindowsX64OtherInstallations": { "zh": "\u81EA\u52A8\u5B89\u88C5\u76EE\u524D\u652F\u6301 Windows x64\u3002\u53EF\u5B89\u88C5 ComfyUI \u540E\u5728\u201C\u8FDE\u63A5\u670D\u52A1\u201D\u4E2D\u586B\u5199\u5730\u5740\u3002", "en": "Automatic installation currently supports Windows x64. Other installations can be accessed through Connect service." },
  "useTheOxlycIsolatedEnvironment": { "zh": "\u4F7F\u7528 Dopi \u72EC\u7ACB\u73AF\u5883", "en": "Use the Dopi isolated environment" },
  "chooseAnEmptyFolderAddModelsYourself": { "zh": "\u8BF7\u9009\u62E9\u7A7A\u76EE\u5F55\uFF1B\u6A21\u578B\u9700\u81EA\u884C\u6DFB\u52A0", "en": "Choose an empty folder; add models yourself" },
  "startAndConnect": { "zh": "\u542F\u52A8\u5E76\u8FDE\u63A5", "en": "Start and connect" },
  "downloadAndStart": { "zh": "\u4E0B\u8F7D\u5E76\u542F\u52A8", "en": "Download and start" },
  "chooseAnExistingInstallation": { "zh": "\u9009\u62E9\u5DF2\u6709\u5B89\u88C5", "en": "Choose an existing installation" },
  "total": { "zh": "\u5171", "en": "Total " },
  "environmentsManuallyAddedFoldersAreRemembered": { "zh": "\u4E2A\u73AF\u5883 \xB7 \u624B\u52A8\u6DFB\u52A0\u540E\u4F1A\u8BB0\u4F4F", "en": " environments \xB7 Manually added folders are remembered" },
  "addFolder": { "zh": "\u6DFB\u52A0\u76EE\u5F55", "en": "Add folder" },
  "detectedLocalInstallations": { "zh": "\u68C0\u6D4B\u5230\u7684\u672C\u5730\u5B89\u88C5", "en": "Detected local installations" },
  "folderUnavailable": { "zh": "\u76EE\u5F55\u4E0D\u53EF\u7528", "en": "Folder unavailable" },
  "remembered": { "zh": "\u5DF2\u8BB0\u4F4F", "en": "Remembered" },
  "detected": { "zh": "\u5DF2\u8BC6\u522B", "en": "Detected" },
  "pythonMissing": { "zh": "\u7F3A\u5C11 Python", "en": "Python missing" },
  "someLocationsHaveNotBeenScanned": { "zh": "\u90E8\u5206\u4F4D\u7F6E\u5C1A\u672A\u68C0\u6D4B\uFF0C", "en": "Some locations have not been scanned. " },
  "addAnInstallationFolderForEnvironmentsNotListed": { "zh": "\u672A\u5217\u51FA\u7684\u73AF\u5883\u53EF\u6DFB\u52A0\u5B89\u88C5\u6587\u4EF6\u5939\u3002", "en": "Add an installation folder for environments not listed here." },
  "loadThisEnvironmentSInstalledPlugins": { "zh": "\u6CBF\u7528\u6B64\u73AF\u5883\u7684\u5DF2\u5B89\u88C5\u63D2\u4EF6", "en": "Load this environment\u2019s installed plugins" },
  "text": { "zh": "\uFF08{{value1}} \u4E2A\uFF09", "en": "({{value1}})" },
  "loadExistingNodesAndFrontendExtensionsAtStartup": { "zh": "\u542F\u52A8\u65F6\u52A0\u8F7D\u539F\u6709\u8282\u70B9\u4E0E\u524D\u7AEF\u6269\u5C55\uFF1B\u4E0D\u81EA\u52A8\u5B89\u88C5\u63D2\u4EF6\u3002", "en": "Load existing nodes and frontend extensions at startup; do not install plugins automatically." },
  "coreModeDisablesThirdPartyPluginsWorkflowsThat": { "zh": "\u6838\u5FC3\u6A21\u5F0F\uFF1A\u7B2C\u4E09\u65B9\u63D2\u4EF6\u4E0D\u52A0\u8F7D\uFF0C\u4F9D\u8D56\u5B83\u4EEC\u7684\u5DE5\u4F5C\u6D41\u4F1A\u63D0\u793A\u7F3A\u5931\u8282\u70B9\u3002", "en": "Core mode disables third-party plugins. Workflows that depend on them will report missing nodes." },
  "theCurrentServiceIsStillInCoreMode": { "zh": "\u5F53\u524D\u670D\u52A1\u4ECD\u4E3A\u6838\u5FC3\u6A21\u5F0F\uFF0C\u4E0B\u65B9\u6309\u94AE\u4F1A\u542F\u52A8\u5305\u542B\u63D2\u4EF6\u7684\u670D\u52A1\u3002", "en": "The current service is still in core mode. The button below starts it with plugins enabled." },
  "useThisInstallationSPythonModelsAndPlugins": { "zh": "\u76F4\u63A5\u4F7F\u7528\u6B64\u5B89\u88C5\u7684 Python\u3001\u6A21\u578B\u548C\u63D2\u4EF6\uFF0C\u4E0D\u590D\u5236\u73AF\u5883\u3002Dopi \u4E0D\u81EA\u52A8\u6539\u4F9D\u8D56\uFF1B\u63D2\u4EF6\u81EA\u8EAB\u53EF\u80FD\u6267\u884C\u521D\u59CB\u5316\u6216\u66F4\u65B0\u3002", "en": "Use this installation\u2019s Python, models, and plugins without copying it. Dopi does not change dependencies automatically; plugins may run their own initialization or updates." },
  "environmentDetailsAndAdvancedSettings": { "zh": "\u73AF\u5883\u8BE6\u60C5\u4E0E\u9AD8\u7EA7\u8BBE\u7F6E", "en": "Environment details and advanced settings" },
  "installationPath": { "zh": "\u5B89\u88C5\u8DEF\u5F84", "en": "Installation path" },
  "existingComfyuiInstallationPath": { "zh": "\u5DF2\u6709 ComfyUI \u5B89\u88C5\u8DEF\u5F84", "en": "Existing ComfyUI installation path" },
  "pasteAPortablePackageOrComfyuiFolderPath": { "zh": "\u53EF\u76F4\u63A5\u7C98\u8D34\u5B89\u88C5\u5305\u6216 ComfyUI \u76EE\u5F55", "en": "Paste a portable package or ComfyUI folder path" },
  "rememberFolder": { "zh": "\u8BB0\u4F4F\u76EE\u5F55", "en": "Remember folder" },
  "pythonExecutableOptional": { "zh": "\u6307\u5B9A Python\uFF08\u53EF\u9009\uFF09", "en": "Python executable (optional)" },
  "comfyuiPythonPath": { "zh": "ComfyUI Python \u8DEF\u5F84", "en": "ComfyUI Python path" },
  "leaveBlankToDetectTheSelectedInstallationS": { "zh": "\u7559\u7A7A\uFF0C\u7531\u7A0B\u5E8F\u8BC6\u522B\u6240\u9009\u5B89\u88C5\u7684\u914D\u5957\u73AF\u5883", "en": "Leave blank to detect the selected installation\u2019s runtime" },
  "choosePython": { "zh": "\u9009\u62E9 Python", "en": "Choose Python" },
  "detected2": { "zh": "\u8BC6\u522B\u5230\uFF1A", "en": "Detected: " },
  "reusedModelFolders": { "zh": "\u6CBF\u7528\u6A21\u578B\u76EE\u5F55\uFF1A", "en": "Reused model folders: " },
  "reusedPathConfiguration": { "zh": "\u6CBF\u7528\u8DEF\u5F84\u914D\u7F6E\uFF1A", "en": "Reused path configuration: " },
  "pluginFolders": { "zh": "\u63D2\u4EF6\u76EE\u5F55\uFF1A", "en": "Plugin folders: " },
  "localRuntimeMode": { "zh": "\u672C\u5730\u8FD0\u884C\u65B9\u5F0F", "en": "Local runtime mode" },
  "localComfyuiRuntimeMode": { "zh": "\u672C\u5730 ComfyUI \u8FD0\u884C\u65B9\u5F0F", "en": "Local ComfyUI runtime mode" },
  "autoDetectGpuCpuFromTheEnvironment": { "zh": "\u81EA\u52A8\uFF08\u6839\u636E\u914D\u5957\u73AF\u5883\u68C0\u6D4B GPU / CPU\uFF09", "en": "Auto (detect GPU / CPU from the environment)" },
  "cpu": { "zh": "CPU", "en": "CPU" },
  "directml": { "zh": "DirectML", "en": "DirectML" },
  "serviceRunningClosingTheEditorWillNotStop": { "zh": "\u670D\u52A1\u8FD0\u884C\u4E2D\uFF0C\u5173\u95ED\u7F16\u8F91\u5668\u4E0D\u4F1A\u505C\u6B62", "en": "Service running; closing the editor will not stop it" },
  "detectTheEnvironmentAndReuseExistingModels": { "zh": "\u81EA\u52A8\u8BC6\u522B\u73AF\u5883\uFF0C\u6CBF\u7528\u539F\u6A21\u578B", "en": "Detect the environment and reuse existing models" },
  "loadPluginsAndConnect": { "zh": "\u52A0\u8F7D\u63D2\u4EF6\u5E76\u8FDE\u63A5", "en": "Load plugins and connect" },
  "comfyui": { "zh": "ComfyUI", "en": "ComfyUI" },
  "workflow": { "zh": "\u5DE5\u4F5C\u6D41", "en": "workflow" },
  "connectionSettings": { "zh": "\u8FDE\u63A5\u8BBE\u7F6E", "en": "Connection settings" },
  "comfyuiServiceUrl": { "zh": "ComfyUI \u670D\u52A1\u5730\u5740", "en": "ComfyUI service URL" },
  "testAndUse": { "zh": "\u6D4B\u8BD5\u5E76\u4F7F\u7528", "en": "Test and use" },
  "environmentSettings": { "zh": "\u73AF\u5883\u8BBE\u7F6E", "en": "Environment settings" },
  "preview3": { "zh": "{{value1}}\u9884\u89C8", "en": "{{value1}} preview" },
  "doubleClickToViewTheWorkflow": { "zh": "\u53CC\u51FB\u67E5\u770B\u5DE5\u4F5C\u6D41", "en": "Double-click to view the workflow" },
  "doubleClickToCreateAWorkflow": { "zh": "\u53CC\u51FB\u65B0\u5EFA\u5DE5\u4F5C\u6D41", "en": "Double-click to create a workflow" },
  "tabs": { "zh": " \xB7 {{value1}} \u4E2A\u6807\u7B7E", "en": "\xB7 {{value1}} tabs" },
  "startService": { "zh": "\u542F\u52A8\u670D\u52A1", "en": "Start service" },
  "openEditor": { "zh": "\u6253\u5F00\u7F16\u8F91\u5668", "en": "Open editor" },
  "newWorkflow": { "zh": "\u65B0\u5EFA\u5DE5\u4F5C\u6D41", "en": "New workflow" },
  "taskSubmittedRunAgainAfterCompletionRefreshOr": { "zh": "\u4EFB\u52A1\u5DF2\u63D0\u4EA4\uFF0C\u5B8C\u6210\u540E\u53EF\u518D\u6B21\u8FD0\u884C\uFF1B\u53EF\u5728\u4E0B\u65B9\u5237\u65B0\u6216\u53D6\u6D88", "en": "Task submitted. Run again after completion; refresh or cancel below" },
  "runLastSelectedTab": { "zh": "\u8FD0\u884C{{value1}}\uFF08\u6700\u540E\u9009\u4E2D\u7684\u6807\u7B7E\uFF09", "en": "Run {{value1}} (last selected tab)" },
  "run": { "zh": "\u8FD0\u884C", "en": "Run" },
  "myWorkflowsSharedAcrossProjects": { "zh": "\u6211\u7684\u5DE5\u4F5C\u6D41\uFF08\u6240\u6709\u9879\u76EE\u5171\u7528\uFF09", "en": "My workflows (shared across projects)" },
  "importWorkflow": { "zh": "\u5BFC\u5165\u5DE5\u4F5C\u6D41", "en": "Import workflow" },
  "exportWorkflow": { "zh": "\u5BFC\u51FA\u5DE5\u4F5C\u6D41", "en": "Export workflow" },
  "downloadCurrentWorkflowJson": { "zh": "\u4E0B\u8F7D\u5F53\u524D\u5DE5\u4F5C\u6D41 JSON", "en": "Download current workflow JSON" },
  "cancelThisWorkflowTask": { "zh": "\u53D6\u6D88\u6B64\u5DE5\u4F5C\u6D41\u4EFB\u52A1", "en": "Cancel this workflow task" },
  "refreshWorkflowStatus": { "zh": "\u5237\u65B0\u5DE5\u4F5C\u6D41\u72B6\u6001", "en": "Refresh workflow status" },
  "refreshTaskStatus": { "zh": "\u5237\u65B0\u4EFB\u52A1\u72B6\u6001", "en": "Refresh task status" },
  "sharedAcrossProjectsAndRetainedWhenSwitchingEnvironments": { "zh": "\u6240\u6709\u9879\u76EE\u5171\u7528\uFF0C\u5207\u6362\u73AF\u5883\u540E\u4ECD\u4FDD\u7559\u3002\u6309\u540D\u79F0\u6392\u5217\u3002", "en": "Shared across projects and retained when switching environments. Sorted by name." },
  "closeMyWorkflows": { "zh": "\u5173\u95ED\u6211\u7684\u5DE5\u4F5C\u6D41", "en": "Close My workflows" },
  "openFolder": { "zh": "\u6253\u5F00\u6587\u4EF6\u5939", "en": "Open folder" },
  "editItInTheCurrentNodeAfterSelecting": { "zh": "\u4F7F\u7528\u540E\u5728\u5F53\u524D\u8282\u70B9\u7F16\u8F91\uFF0C\u4FEE\u6539\u548C\u8FD0\u884C\u7ED3\u679C\u4FDD\u5B58\u5728\u5F53\u524D\u9879\u76EE\u3002", "en": "Edit it in the current node after selecting it. Changes and results are saved in this project." },
  "loadingWorkflows": { "zh": "\u6B63\u5728\u8BFB\u53D6\u5DE5\u4F5C\u6D41\u2026", "en": "Loading workflows\u2026" },
  "noPersonalWorkflowsYetYouCanImportMultiple": { "zh": "\u8FD8\u6CA1\u6709\u4E2A\u4EBA\u5DE5\u4F5C\u6D41\u3002\u53EF\u4EE5\u4E00\u6B21\u5BFC\u5165\u591A\u4E2A JSON \u6587\u4EF6\u3002", "en": "No personal workflows yet. You can import multiple JSON files at once." },
  "use": { "zh": "\u4F7F\u7528", "en": "Use" },
  "download": { "zh": "\u4E0B\u8F7D {{value1}}", "en": "Download {{value1}}" },
  "downloadWorkflowJson": { "zh": "\u4E0B\u8F7D\u5DE5\u4F5C\u6D41 JSON", "en": "Download workflow JSON" },
  "personalLibraryLocation": { "zh": "\u4E2A\u4EBA\u5E93\u4F4D\u7F6E", "en": "Personal library location" },
  "connectToARunningService": { "zh": "\u8FDE\u63A5\u6B63\u5728\u8FD0\u884C\u7684\u670D\u52A1", "en": "Connect to a running service" },
  "showsRespondingServicesIncludingLocalEnvironmentsStartedBy": { "zh": "\u663E\u793A\u5DF2\u54CD\u5E94\u7684\u670D\u52A1\uFF0C\u5305\u542B\u5176\u4ED6\u8F6F\u4EF6\u542F\u52A8\u7684\u672C\u673A\u73AF\u5883", "en": "Shows responding services, including local environments started by other apps" },
  "running": { "zh": "\u4E2A\u8FD0\u884C\u4E2D", "en": "running" },
  "refreshServices": { "zh": "\u5237\u65B0\u670D\u52A1", "en": "Refresh services" },
  "runningServices": { "zh": "\u6B63\u5728\u8FD0\u884C\u7684\u670D\u52A1", "en": "Running services" },
  "minimaxEnvironment": { "zh": "MiniMax \u73AF\u5883", "en": "MiniMax environment" },
  "simpaiEnvironment": { "zh": "SimpAI \u73AF\u5883", "en": "SimpAI environment" },
  "comfyuiService": { "zh": "ComfyUI \u670D\u52A1", "en": "ComfyUI service" },
  "currentConnection": { "zh": "\u5F53\u524D\u8FDE\u63A5 \xB7 ", "en": "Current connection \xB7 " },
  "running2": { "zh": "\u8FD0\u884C\u4E2D", "en": "Running" },
  "v": { "zh": "\xB7 v", "en": "\xB7 v" },
  "managedByOxlycCanBeStoppedHere": { "zh": "\u7531 Dopi \u7BA1\u7406\uFF0C\u53EF\u5728\u6B64\u505C\u6B62", "en": "Managed by Dopi; can be stopped here" },
  "startedExternallyStopItInTheOriginalApp": { "zh": "\u5916\u90E8\u542F\u52A8\uFF0C\u8BF7\u5728\u539F\u8F6F\u4EF6\u6216\u7EC8\u7AEF\u505C\u6B62", "en": "Started externally; stop it in the original app or terminal" },
  "loadExistingPlugins": { "zh": "\u5141\u8BB8\u52A0\u8F7D\u539F\u6709\u63D2\u4EF6", "en": "Load existing plugins" },
  "coreModePluginsDisabled": { "zh": "\u6838\u5FC3\u6A21\u5F0F \xB7 \u63D2\u4EF6\u672A\u52A0\u8F7D", "en": "Core mode \xB7 Plugins disabled" },
  "noRunningServicesFoundEnterAnAddressOr": { "zh": "\u672A\u53D1\u73B0\u8FD0\u884C\u4E2D\u7684\u670D\u52A1\uFF0C\u53EF\u586B\u5199\u5730\u5740\uFF0C\u6216\u4ECE\u201C\u672C\u673A\u73AF\u5883\u201D\u542F\u52A8\u3002", "en": "No running services found. Enter an address or start one from Local environment." },
  "enterAnAddressManually": { "zh": "\u624B\u52A8\u586B\u5199\u5730\u5740", "en": "Enter an address manually" },
  "serviceUrl": { "zh": "\u670D\u52A1\u5730\u5740", "en": "Service URL" },
  "existingComfyuiUrl": { "zh": "\u5DF2\u6709 ComfyUI \u5730\u5740", "en": "Existing ComfyUI URL" },
  "http1270018188": { "zh": "http://127.0.0.1:8188", "en": "http://127.0.0.1:8188" },
  "stopThisServiceInTheAppOrTerminal": { "zh": "\u6B64\u670D\u52A1\u8BF7\u5728\u542F\u52A8\u5B83\u7684\u8F6F\u4EF6\u6216\u7EC8\u7AEF\u4E2D\u505C\u6B62\u3002", "en": "Stop this service in the app or terminal that started it." },
  "closingTheEditorKeepsTheServiceRunningExiting": { "zh": "\u5173\u95ED\u7F16\u8F91\u7A97\u53E3\u53EF\u7EE7\u7EED\u8FD0\u884C\uFF1B\u9000\u51FA Dopi \u4F1A\u505C\u6B62\u672C\u8F6F\u4EF6\u7BA1\u7406\u7684\u670D\u52A1\u548C\u672A\u5B8C\u6210\u4EFB\u52A1\u3002", "en": "Closing the editor keeps the service running. Exiting Dopi stops services and unfinished tasks managed by this app." },
  "closingTheEditorDoesNotStopTheService": { "zh": "\u5173\u95ED\u7F16\u8F91\u5668\u4E0D\u4F1A\u505C\u6B62\u670D\u52A1", "en": "Closing the editor does not stop the service" },
  "connect": { "zh": "\u8FDE\u63A5\u4F7F\u7528", "en": "Connect" },
  "localEnvironment": { "zh": "\u672C\u673A\u73AF\u5883", "en": "Local environment" },
  "downloadAndInstall": { "zh": "\u4E0B\u8F7D\u5B89\u88C5", "en": "Download and install" },
  "connectService": { "zh": "\u8FDE\u63A5\u670D\u52A1", "en": "Connect service" },
  "comfyuiEnvironmentSettings": { "zh": "ComfyUI \u73AF\u5883\u8BBE\u7F6E", "en": "ComfyUI environment settings" },
  "comfyuiEnvironment": { "zh": "ComfyUI \u73AF\u5883", "en": "ComfyUI environment" },
  "chooseAnEnvironmentAndConnectWorkflows": { "zh": "\u9009\u62E9\u73AF\u5883\uFF0C\u8FDE\u63A5\u5DE5\u4F5C\u6D41", "en": "Choose an environment and connect workflows" },
  "scanningInBackground": { "zh": "\u540E\u53F0\u626B\u63CF\u4E2D\u2026", "en": "Scanning in background\u2026" },
  "scanLocalEnvironments": { "zh": "\u626B\u63CF\u672C\u673A\u73AF\u5883", "en": "Scan local environments" },
  "closeEnvironmentSettings": { "zh": "\u5173\u95ED\u73AF\u5883\u8BBE\u7F6E", "en": "Close environment settings" },
  "searchingForInstallationsInTheBackgroundYouCan": { "zh": "\u6B63\u5728\u540E\u53F0\u67E5\u627E\u5B89\u88C5\u76EE\u5F55\uFF0C\u53EF\u4EE5\u7EE7\u7EED\u4F7F\u7528\u6216\u5173\u95ED\u6B64\u7A97\u53E3\u3002", "en": "Searching for installations in the background. You can keep working or close this window." },
  "startCurrentService": { "zh": "\u542F\u52A8\u5F53\u524D\u670D\u52A1", "en": "Start current service" },
  "loadingSavedEnvironments": { "zh": "\u6B63\u5728\u8BFB\u53D6\u5DF2\u4FDD\u5B58\u7684\u73AF\u5883\u2026", "en": "Loading saved environments\u2026" },
  "environmentSetup": { "zh": "\u73AF\u5883\u4F7F\u7528\u65B9\u5F0F", "en": "Environment setup" },
  "cancelInstallationStartup": { "zh": "\u53D6\u6D88\u5B89\u88C5 / \u542F\u52A8", "en": "Cancel installation / startup" },
  "log": { "zh": "\u65E5\u5FD7\uFF1A", "en": "Log: " },
  "stopService": { "zh": "\u505C\u6B62\u670D\u52A1", "en": "Stop service" },
  "confirmStoppingComfyui": { "zh": "\u786E\u8BA4\u505C\u6B62 ComfyUI \u670D\u52A1", "en": "Confirm stopping ComfyUI" },
  "thisServiceHasUnfinishedTasks": { "zh": "\u670D\u52A1\u4E0A\u8FD8\u6709\u672A\u5B8C\u6210\u4EFB\u52A1", "en": "This service has unfinished tasks" },
  "running3": { "zh": "\u4E2A\u6B63\u5728\u8FD0\u884C\uFF0C", "en": " running, " },
  "queuedStoppingInterruptsTasksOnThisServiceIncluding": { "zh": "\u4E2A\u7B49\u5F85\u8FD0\u884C\u3002\u505C\u6B62\u5C06\u4E2D\u65AD\u6B64\u670D\u52A1\u4E0A\u7684\u4EFB\u52A1\uFF0C\u5305\u62EC\u5176\u4ED6\u5DE5\u4F5C\u6D41\u63D0\u4EA4\u7684\u4EFB\u52A1\u3002", "en": " queued. Stopping interrupts tasks on this service, including tasks submitted by other workflows." },
  "savedWorkflowsModelsAndOutputFilesArePreserved": { "zh": "\u5DF2\u4FDD\u5B58\u7684\u5DE5\u4F5C\u6D41\u3001\u6A21\u578B\u548C\u7ED3\u679C\u6587\u4EF6\u4F1A\u4FDD\u7559\u3002", "en": "Saved workflows, models, and output files are preserved." },
  "keepRunning": { "zh": "\u7EE7\u7EED\u8FD0\u884C", "en": "Keep running" },
  "stopAndInterruptTasks": { "zh": "\u505C\u6B62\u5E76\u4E2D\u65AD\u4EFB\u52A1", "en": "Stop and interrupt tasks" },
  "workflowStorageIndependentOfTheEnvironment": { "zh": "\u5DE5\u4F5C\u6D41\u4FDD\u5B58\u4F4D\u7F6E \xB7 \u72EC\u7ACB\u4E8E\u73AF\u5883", "en": "Workflow storage \xB7 Independent of the environment" },
  "myWorkflowsAvailableThroughTheNodeSFolder": { "zh": "\u4E2A\u4EBA\u5E93\u5728\u8282\u70B9\u7684\u6587\u4EF6\u5939\u6309\u94AE\u201C\u6211\u7684\u5DE5\u4F5C\u6D41\u201D\u4E2D\uFF0C\u6240\u6709\u9879\u76EE\u5171\u7528\u3002\u73AF\u5883\u5DE5\u4F5C\u6D41\u4E0E\u5F53\u524D\u8282\u70B9\u8349\u7A3F\u5206\u5F00\u4FDD\u5B58\u3002", "en": "My workflows, available through the node\u2019s folder button, is shared across projects. Environment workflows and the current node draft are saved separately." },
  "environmentWorkflowsInTheEditorListsTheSelected": { "zh": "\u7F16\u8F91\u5668\u7684\u201C\u73AF\u5883\u5DE5\u4F5C\u6D41\u201D\u81EA\u52A8\u5217\u51FA\u5F53\u524D\u73AF\u5883\u5DF2\u6709\u7684\u5DE5\u4F5C\u6D41\u3002\u4FEE\u6539\u548C\u65B0\u5EFA\u5185\u5BB9\u4FDD\u5B58\u5728\u5F53\u524D\u9879\u76EE\uFF0C\u539F\u6587\u4EF6\u4E0D\u53D8\uFF1B\u5207\u6362\u73AF\u5883\u4F1A\u66F4\u65B0\u6765\u6E90\u5217\u8868\uFF0C\u5E76\u4FDD\u7559\u5F53\u524D\u8349\u7A3F\u3002", "en": "Environment workflows in the editor lists the selected environment\u2019s workflows automatically. Changes and new content are saved in the current project; original files stay unchanged. Switching environments updates the source list and preserves the current draft." },
  "readFrom": { "zh": "\u8BFB\u53D6\uFF1A", "en": "Read from: " },
  "currentProjectStorage": { "zh": "\u5F53\u524D\u9879\u76EE\u4FDD\u5B58\u4F4D\u7F6E", "en": "Current project storage" },
  "workflowJsonIsTheCurrentNodeSAutosave": { "zh": "workflow.json \u662F\u5F53\u524D\u8282\u70B9\u7684\u81EA\u52A8\u4FDD\u5B58\u8BB0\u5F55\uFF1B\u7F16\u8F91\u5668\u53E6\u5B58\u7684 JSON \u5728 userdata/workflows \u4E2D\u3002\u9700\u8981\u901A\u7528 JSON \u65F6\uFF0C\u8BF7\u4F7F\u7528\u8282\u70B9\u4E0A\u7684\u201C\u5BFC\u51FA\u5DE5\u4F5C\u6D41\u201D\u3002", "en": "workflow.json is the current node\u2019s autosave. JSON files saved separately in the editor are under userdata/workflows. Use Export workflow on the node for portable JSON." },
  "draftsFromBeforeASingleWorkflowNodeSwitch": { "zh": "\u5355\u5DE5\u4F5C\u6D41\u8282\u70B9\u5207\u6362\u524D\u7684\u8349\u7A3F\u4FDD\u5B58\u5728\u201C\u5207\u6362\u524D\u81EA\u52A8\u4FDD\u7559\u201D\u4E2D\uFF0C\u53EF\u4ECE\u7F16\u8F91\u5668\u7684\u5DE5\u4F5C\u6D41\u5217\u8868\u91CD\u65B0\u6253\u5F00\u3002", "en": "Drafts from before a single-workflow node switch are kept under Automatically preserved before switching and can be reopened from the editor\u2019s workflow list." },
  "openCurrentNodeFolder": { "zh": "\u6253\u5F00\u5F53\u524D\u8282\u70B9\u6587\u4EF6\u5939", "en": "Open current node folder" },
  "importExistingWorkflows": { "zh": "\u5BFC\u5165\u5DF2\u6709\u5DE5\u4F5C\u6D41", "en": "Import existing workflows" },
  "enlargedGeneratedImagePreview": { "zh": "\u751F\u6210\u56FE\u7247\u653E\u5927\u9884\u89C8", "en": "Enlarged generated image preview" },
  "doubleClickTheImageOrPressEscTo": { "zh": "\u53CC\u51FB\u56FE\u7247\u6216\u6309 Esc \u9000\u51FA", "en": "Double-click the image or press Esc to close" },
  "closeEnlargedImagePreview": { "zh": "\u5173\u95ED\u56FE\u7247\u653E\u5927\u9884\u89C8", "en": "Close enlarged image preview" },
  "originalGeneratedImage": { "zh": "\u751F\u6210\u56FE\u7247\u539F\u56FE", "en": "Original generated image" },
  "noImageConfigured": { "zh": "\u672A\u914D\u7F6E\u56FE\u7247", "en": "No image configured" },
  "lora": { "zh": "LoRA \xB7", "en": "LoRA \xB7" },
  "selected2": { "zh": "\u4E2A\u5DF2\u9009\u62E9", "en": "selected" },
  "clickToReplaceLora": { "zh": "\u70B9\u51FB\u66F4\u6362 LoRA", "en": "Click to replace LoRA" },
  "displayNameUsageNotes": { "zh": "\u4E2D\u6587\u540D / \u7528\u9014\u5907\u6CE8", "en": "Display name / usage notes" },
  "displayNameOrUsageNotes": { "zh": "{{value1}} \u4E2D\u6587\u540D\u6216\u7528\u9014\u5907\u6CE8", "en": "{{value1}} display name or usage notes" },
  "forExampleInkWashCharacterStyle": { "zh": "\u4F8B\u5982\uFF1A\u6C34\u58A8\u4EBA\u7269\u98CE\u683C", "en": "For example: ink-wash character style" },
  "weight": { "zh": "\u6743\u91CD", "en": "Weight" },
  "loraWeight": { "zh": "LoRA {{value1}} \u6743\u91CD", "en": "LoRA {{value1}} weight" },
  "loraWeightSlider": { "zh": "LoRA {{value1}} \u6743\u91CD\u6ED1\u5757", "en": "LoRA {{value1}} weight slider" },
  "enable": { "zh": "\u542F\u7528", "en": "Enable" },
  "setImage": { "zh": "\u914D\u7F6E\u56FE\u7247", "en": "Set image" },
  "remove": { "zh": "\u79FB\u9664 {{value1}}", "en": "Remove {{value1}}" },
  "addLora": { "zh": "\u6DFB\u52A0 LoRA", "en": "Add LoRA" },
  "preparingLoraCovers": { "zh": "\u6B63\u5728\u6574\u7406 LoRA \u5C01\u9762\u2026", "en": "Preparing LoRA covers\u2026" },
  "lorasWithConfiguredCoversAppearFirst": { "zh": "\u5DF2\u914D\u7F6E\u5C01\u9762\u7684 LoRA \u4F18\u5148\u663E\u793A", "en": "LoRAs with configured covers appear first" },
  "searchLoras": { "zh": "\u641C\u7D22 LoRA", "en": "Search LoRAs" },
  "searchNamesOrSavedNotes": { "zh": "\u641C\u7D22\u540D\u79F0\u6216\u5DF2\u914D\u7F6E\u7684\u4E2D\u6587\u5907\u6CE8", "en": "Search names or saved notes" },
  "collapseLoraPicker": { "zh": "\u6536\u8D77 LoRA \u9009\u62E9", "en": "Collapse LoRA picker" },
  "noAvailableLorasFound": { "zh": "\u6CA1\u6709\u627E\u5230\u53EF\u7528 LoRA", "en": "No available LoRAs found" },
  "previousPage": { "zh": "\u4E0A\u4E00\u9875", "en": "Previous page" },
  "nextPage": { "zh": "\u4E0B\u4E00\u9875", "en": "Next page" },
  "modelFiles": { "zh": "\u6A21\u578B\u6587\u4EF6 \xB7", "en": "Model files \xB7 " },
  "ready": { "zh": "\u5DF2\u5C31\u7EEA", "en": "Ready" },
  "missing": { "zh": "\u7F3A\u5C11 {{value1}} \u4E2A", "en": "{{value1}} missing" },
  "checking": { "zh": "\u6B63\u5728\u68C0\u67E5\u2026", "en": "Checking\u2026" },
  "checkFilesRequiredByTheCurrentPresetAnd": { "zh": "\u68C0\u67E5\u5F53\u524D\u9884\u8BBE\u53CA\u6A21\u578B\u9009\u62E9\u6240\u9700\u7684\u6587\u4EF6\uFF1B\u7F3A\u5931\u65F6\u53EF\u5728\u8FD9\u91CC\u4E0B\u8F7D\u3002", "en": "Check files required by the current preset and model selections; download missing files here." },
  "noMissingFilesDetectedForThisSelectionYou": { "zh": "\u5F53\u524D\u9009\u62E9\u672A\u68C0\u6D4B\u5230\u7F3A\u5931\u6587\u4EF6\uFF0C\u65E0\u9700\u4E0B\u8F7D\uFF0C\u53EF\u4EE5\u76F4\u63A5\u751F\u6210\u3002", "en": "No missing files detected for this selection. You can generate now." },
  "downloadAllMissingModels": { "zh": "\u4E0B\u8F7D\u5168\u90E8\u7F3A\u5931\u6A21\u578B", "en": "Download all missing models" },
  "downloadProgress": { "zh": "{{value1}} \u4E0B\u8F7D\u8FDB\u5EA6", "en": "{{value1}} download progress" },
  "retryDownload": { "zh": "\u91CD\u8BD5\u4E0B\u8F7D", "en": "Retry download" },
  "verifying": { "zh": "\u6B63\u5728\u6821\u9A8C\u2026", "en": "Verifying\u2026" },
  "downloading": { "zh": "\u4E0B\u8F7D\u4E2D\u2026", "en": "Downloading\u2026" },
  "download2": { "zh": "\u4E0B\u8F7D", "en": "Download" },
  "noDownloadSourceIsAvailableForTheSelected": { "zh": "\u5F53\u524D\u9009\u62E9\u7684\u6587\u4EF6\u6CA1\u6709\u53EF\u7528\u4E0B\u8F7D\u6E90\uFF0C\u6216\u670D\u52A1\u672A\u5141\u8BB8\u4E0B\u8F7D\u3002\u8BF7\u68C0\u67E5\u6A21\u578B\u9009\u62E9\u4E0E\u539F\u59CB Web \u9875\u9762\u7684\u4E0B\u8F7D\u6743\u9650\u3002", "en": "No download source is available for the selected files, or the service does not permit downloading. Check the model selection and download permissions on the original web page." },
  "uploadFile": { "zh": "\u4E0A\u4F20\u6587\u4EF6", "en": "Upload file" },
  "browseProjectAssets": { "zh": "\u6D4F\u89C8\u9879\u76EE\u7D20\u6750", "en": "Browse project assets" },
  "doubleClickToEnlargeTheGeneratedImage": { "zh": "\u53CC\u51FB\u653E\u5927\u751F\u6210\u56FE\u7247", "en": "Double-click to enlarge the generated image" },
  "doubleClickToEnlarge": { "zh": "\u53CC\u51FB\u653E\u5927\u56FE\u7247", "en": "Double-click to enlarge" },
  "generatedResults": { "zh": "\u751F\u6210\u7ED3\u679C", "en": "Generated results" },
  "audioResults": { "zh": "\u97F3\u9891\u7ED3\u679C", "en": "Audio results" },
  "cThinkAiIsGenerating": { "zh": "C-Think AI \u6B63\u5728\u751F\u6210\u2026", "en": "C-Think AI is generating\u2026" },
  "generationComplete": { "zh": "\u751F\u6210\u5B8C\u6210", "en": "Generation complete" },
  "localGenerationTerminal": { "zh": "LOCAL GENERATION TERMINAL", "en": "LOCAL GENERATION TERMINAL" },
  "connectedTo": { "zh": "\u5DF2\u8FDE\u63A5 {{value1}}", "en": "Connected to {{value1}}" },
  "advancedOptions": { "zh": "\u9AD8\u7EA7\u9009\u9879", "en": "Advanced options" },
  "modelsAndTools": { "zh": "\u6A21\u578B\u4E0E\u5DE5\u5177", "en": "Models and tools" },
  "modelsTools": { "zh": "MODELS & TOOLS \xB7", "en": "MODELS & TOOLS \xB7" },
  "showMissingModels": { "zh": "\u663E\u793A\u7F3A\u5931\u6A21\u578B", "en": "Show missing models" },
  "current": { "zh": "\u5F53\u524D", "en": "Current" },
  "missingModels": { "zh": "\u7F3A\u6A21\u578B", "en": "Missing models" },
  "noMediaRequired": { "zh": "\u65E0\u9700\u7D20\u6750", "en": "No media required" },
  "mediaRequired": { "zh": "\u9700\u7D20\u6750", "en": "Media required" },
  "waitingForResults": { "zh": "\u7B49\u5F85\u751F\u6210\u7ED3\u679C", "en": "Waiting for results" },
  "history": { "zh": "\u5386\u53F2\u8BB0\u5F55", "en": "History" },
  "ctrlWheelToResizeThumbnailsCurrent": { "zh": "Ctrl + \u6EDA\u8F6E\u7F29\u653E\u7F29\u7565\u56FE \xB7 \u5F53\u524D", "en": "Ctrl + wheel to resize thumbnails \xB7 Current " },
  "px": { "zh": "px", "en": "px" },
  "noGenerationHistoryYet": { "zh": "\u8FD8\u6CA1\u6709\u751F\u6210\u8BB0\u5F55", "en": "No generation history yet" },
  "collapse": { "zh": "\u6536\u8D77 \u2212", "en": "Collapse \u2212" },
  "expand": { "zh": "\u5C55\u5F00 +", "en": "Expand +" },
  "prompt": { "zh": "\u63D0\u793A\u8BCD / Prompt", "en": "Prompt" },
  "describeWhatYouWantToGenerate": { "zh": "\u63CF\u8FF0\u4F60\u60F3\u751F\u6210\u7684\u5185\u5BB9\u2026", "en": "Describe what you want to generate\u2026" },
  "parameters": { "zh": "\u53C2\u6570\u8BBE\u7F6E", "en": "Parameters" },
  "inputMedia": { "zh": "\u8F93\u5165\u7D20\u6750", "en": "Input media" },
  "add": { "zh": "\u6DFB\u52A0", "en": "Add" },
  "referenceImages": { "zh": "\u53C2\u8003\u56FE\u7247", "en": "Reference images" },
  "upTo": { "zh": "\xB7 \u6700\u591A", "en": "\xB7 Up to " },
  "imageCount": { "zh": "\u751F\u6210\u6570\u91CF / Images", "en": "Image count" },
  "advancedOptions2": { "zh": "\u9AD8\u7EA7\u9009\u9879 / Advanced", "en": "Advanced options" },
  "checkedMeansEnabledTurnOffForRtx20": { "zh": "\u52FE\u9009\u8868\u793A\u542F\u7528\uFF1BRTX 20 \u7CFB\u53CA\u4EE5\u4E0B\u8BF7\u5173\u95ED\uFF0C\u5176\u4ED6\u663E\u5361\u4FDD\u6301 C-Think AI \u9ED8\u8BA4\u503C\u5373\u53EF\u3002", "en": "Checked means enabled. Turn off for RTX 20-series and older GPUs; keep the C-Think AI default for other GPUs." },
  "modelConfiguration": { "zh": "\u6A21\u578B\u914D\u7F6E", "en": "Model configuration" },
  "stop": { "zh": "\u505C\u6B62", "en": "Stop" },
  "startGeneration": { "zh": "\u5F00\u59CB\u751F\u6210", "en": "Start generation" },
  "detectingCThinkAi": { "zh": "\u6B63\u5728\u68C0\u6D4B C-Think AI\u2026", "en": "Detecting C-Think AI\u2026" },
  "couldNotDetectCThinkAi": { "zh": "\u65E0\u6CD5\u68C0\u6D4B C-Think AI", "en": "Could not detect C-Think AI" },
  "setTheCThinkAiFolder": { "zh": "\u9700\u8981\u8BBE\u7F6E C-Think AI \u76EE\u5F55", "en": "Set the C-Think AI folder" },
  "couldNotDetectTheCThinkAiFolder": { "zh": "\u65E0\u6CD5\u68C0\u6D4B C-Think AI \u76EE\u5F55", "en": "Could not detect the C-Think AI folder" },
  "requestingCThinkAiStartup": { "zh": "\u6B63\u5728\u8BF7\u6C42\u542F\u52A8 C-Think AI\u2026", "en": "Requesting C-Think AI startup\u2026" },
  "folderSavedCThinkAiCanNowBe": { "zh": "\u76EE\u5F55\u5DF2\u4FDD\u5B58\uFF0C\u53EF\u4EE5\u542F\u52A8 C-Think AI", "en": "Folder saved. C-Think AI can now be started" },
  "stopCThinkAiBeforeChangingItsInstallation": { "zh": "\u8BF7\u5148\u505C\u6B62 C-Think AI\uFF0C\u518D\u4FEE\u6539\u5B89\u88C5\u76EE\u5F55", "en": "Stop C-Think AI before changing its installation folder" },
  "selectingAFolder": { "zh": "\u9009\u62E9\u76EE\u5F55\u4E2D\u2026", "en": "Selecting a folder\u2026" },
  "changeFolder": { "zh": "\u4FEE\u6539\u76EE\u5F55", "en": "Change folder" },
  "folderSaved": { "zh": "\u76EE\u5F55\u5DF2\u4FDD\u5B58", "en": "Folder saved" },
  "copyErrorDetails": { "zh": "\u590D\u5236\u9519\u8BEF\u4FE1\u606F", "en": "Copy error details" },
  "cThinkAiInstallationFolderNotFound": { "zh": "\u672A\u68C0\u6D4B\u5230 C-Think AI \u5B89\u88C5\u76EE\u5F55", "en": "C-Think AI installation folder not found" },
  "chooseOrPasteTheCompleteLocalAiService": { "zh": "\u8BF7\u9009\u62E9\u6216\u7C98\u8D34\u672C\u5730 AI \u670D\u52A1\u7684\u5B8C\u6574\u5B89\u88C5\u6587\u4EF6\u5939\uFF1B\u8BBE\u7F6E\u53EA\u4FDD\u5B58\u5728\u8FD9\u53F0\u7535\u8111\u4E0A\u3002", "en": "Choose or paste the complete local AI service installation folder. This setting is saved only on this computer." },
  "chooseOrPasteTheLocalAiServiceInstallation": { "zh": "\u9009\u62E9\u6216\u7C98\u8D34\u672C\u5730 AI \u670D\u52A1\u7684\u5B89\u88C5\u8DEF\u5F84", "en": "Choose or paste the local AI service installation path" },
  "browseFolders": { "zh": "\u6D4F\u89C8\u6587\u4EF6\u5939", "en": "Browse folders" },
  "saveFolder": { "zh": "\u4FDD\u5B58\u76EE\u5F55", "en": "Save folder" },
  "imageDimensions": { "zh": "\u753B\u9762\u5C3A\u5BF8", "en": "Image dimensions" },
  "aspectRatio2": { "zh": "\u753B\u9762\u5C3A\u5BF8 / Aspect Ratio", "en": "Aspect ratio" },
  "images": { "zh": "\u56FE\u7247 / Image", "en": "Images" },
  "video2": { "zh": "\u89C6\u9891 / Video", "en": "Video" },
  "audio4": { "zh": "\u97F3\u9891 / Audio", "en": "Audio" },
  "tools": { "zh": "\u5DE5\u5177 / Tools", "en": "Tools" },
  "depthMap": { "zh": "\u6DF1\u5EA6\u56FE", "en": "Depth map" },
  "depthVideoParameters": { "zh": "\u6DF1\u5EA6\u89C6\u9891\u53C2\u6570", "en": "Depth video parameters" },
  "reset": { "zh": "\u91CD\u7F6E", "en": "Reset" },
  "inputSize": { "zh": "\u8F93\u5165\u5C3A\u5BF8", "en": "Input size" },
  "392Minimum": { "zh": "392\uFF08\u6700\u4F4E\uFF09", "en": "392 (minimum)" },
  "518Slow": { "zh": "518\uFF08\u4F1A\u5361\uFF09", "en": "518 (slow)" },
  "700VerySlow": { "zh": "700\uFF08\u4F1A\u5F88\u5361\uFF09", "en": "700 (very slow)" },
  "outputLongEdge": { "zh": "\u8F93\u51FA\u957F\u8FB9", "en": "Output long edge" },
  "720Default": { "zh": "720\uFF08\u9ED8\u8BA4\uFF09", "en": "720 (default)" },
  "frameRate": { "zh": "\u5E27\u7387", "en": "Frame rate" },
  "matchSource": { "zh": "\u8DDF\u968F\u539F\u7247", "en": "Match source" },
  "12FpsDefault": { "zh": "12 fps\uFF08\u9ED8\u8BA4\uFF09", "en": "12 fps (default)" },
  "15Fps": { "zh": "15 fps", "en": "15 fps" },
  "24Fps": { "zh": "24 fps", "en": "24 fps" },
  "30Fps": { "zh": "30 fps", "en": "30 fps" },
  "depthDirection": { "zh": "\u6DF1\u5EA6\u65B9\u5411", "en": "Depth direction" },
  "nearIsBright": { "zh": "\u8FD1\u5904\u4EAE", "en": "Near is bright" },
  "nearIsDark": { "zh": "\u8FD1\u5904\u6697", "en": "Near is dark" },
  "colorMode": { "zh": "\u8272\u5F69\u6A21\u5F0F", "en": "Color mode" },
  "grayscale": { "zh": "\u9ED1\u767D\u7070\u5EA6", "en": "Grayscale" },
  "infernoFalseColor": { "zh": "Inferno \u4F2A\u5F69", "en": "Inferno false color" },
  "keepOriginalVideoAudio": { "zh": "\u4FDD\u7559\u539F\u89C6\u9891\u58F0\u97F3", "en": "Keep original video audio" },
  "regenerateDepthVideo": { "zh": "\u91CD\u65B0\u751F\u6210\u6DF1\u5EA6\u89C6\u9891", "en": "Regenerate depth video" },
  "generateDepthVideo": { "zh": "\u751F\u6210\u6DF1\u5EA6\u89C6\u9891", "en": "Generate depth video" }
};

// electron/i18n/uiMedia.ts
var uiMedia = {
  musicRestartForSettings: { zh: "\u8BF7\u91CD\u65B0\u542F\u52A8\u684C\u9762\u8F6F\u4EF6\u4EE5\u542F\u7528\u97F3\u4E50\u8BBE\u7F6E\u3002", en: "Restart the desktop app to enable music settings." },
  musicLoadFailed: { zh: "\u8BFB\u53D6\u97F3\u4E50\u8BBE\u7F6E\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002", en: "Could not load music settings. Try again." },
  musicRestartBeforeSaving: { zh: "\u8BF7\u91CD\u65B0\u542F\u52A8\u684C\u9762\u8F6F\u4EF6\u540E\u518D\u4FDD\u5B58\u3002", en: "Restart the desktop app before saving." },
  musicSettingsSaved: { zh: "\u5DF2\u4FDD\u5B58\uFF0C\u97F3\u4E50\u7A97\u53E3\u4E0B\u4E00\u6B21\u8BF7\u6C42\u4F1A\u4F7F\u7528\u65B0\u8BBE\u7F6E\u3002", en: "Saved. The music window will use the new settings for its next request." },
  musicSaveFailed: { zh: "\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002", en: "Could not save settings. Try again." },
  musicConnectAnalysisSource: { zh: "\u8BF7\u5148\u5728\u300CAI \u4E0E\u6A21\u578B\u300D\u8FDE\u63A5\u5BA2\u6237\u7AEF\u6216 API\u3002", en: "Connect a client or API in AI & models first." },
  musicClient: { zh: "\u5BA2\u6237\u7AEF", en: "Client" },
  musicNotReady: { zh: "\uFF08\u672A\u5C31\u7EEA\uFF09", en: " (not ready)" },
  musicDefaultModel: { zh: "\u9ED8\u8BA4\u6A21\u578B", en: "default model" },
  sentenceEnd: { zh: "\u3002", en: "." },
  "emptyNodeTest": { "zh": "\u7A7A\u8282\u70B9\u6D4B\u8BD5 \xB7 {{value1}}", "en": "Empty node test \xB7 {{value1}}" },
  "musicGenerationGuide": { "zh": "\u914D\u4E50\u8BF4\u660E", "en": "Music generation guide" },
  "voiceConversionGuide": { "zh": "\u58F0\u97F3\u8F6C\u6362\u8BF4\u660E", "en": "Voice conversion guide" },
  "stemSeparationGuide": { "zh": "\u97F3\u4E50\u5206\u8F68\u8BF4\u660E", "en": "Stem separation guide" },
  "speechAndVoiceCloning": { "zh": "\u914D\u97F3\u4E0E\u58F0\u97F3\u514B\u9686", "en": "Speech and voice cloning" },
  "describeStyleMoodInstrumentsAndRhythmToGenerate": { "zh": "\u7528\u6587\u5B57\u63CF\u8FF0\u98CE\u683C\u3001\u60C5\u7EEA\u3001\u4E50\u5668\u548C\u8282\u594F\uFF0C\u751F\u6210 3 \u79D2\u201310 \u5206\u949F\u7684\u65B0\u914D\u4E50\u3002\u9009\u62E9\u201C\u7EAF\u97F3\u4E50\u201D\u53EF\u786E\u4FDD\u65E0\u4EBA\u58F0\u3002", "en": "Describe style, mood, instruments, and rhythm to generate 3 seconds to 10 minutes of new music. Choose Instrumental to exclude vocals." },
  "referenceDemoUseMusicalCharacteristicsFromTheSelected": { "zh": "\u53C2\u8003 demo\uFF1A\u63D0\u53D6\u9009\u533A\u7684\u97F3\u4E50\u7279\u5F81\uFF0C\u751F\u6210\u4E00\u9996\u65B0\u7684\u914D\u4E50\u3002", "en": "Reference demo: use musical characteristics from the selected section to generate a new track." },
  "inpaintingChangeTheArrangementOrLyricsInA": { "zh": "\u5C40\u90E8\u91CD\u7ED8\uFF1A\u4FEE\u6539\u9009\u5B9A\u7247\u6BB5\u7684\u7F16\u66F2\u6216\u6B4C\u8BCD\uFF0C\u4FDD\u7559\u524D\u540E\u97F3\u4E50\u3002", "en": "Inpainting: change the arrangement or lyrics in a selected section while preserving the surrounding music." },
  "referenceMusicAndOfficialCapabilities": { "zh": "\u53C2\u8003\u97F3\u4E50\u4E0E\u5B98\u65B9\u529F\u80FD", "en": "Reference music and official capabilities" },
  "musicV2V25SupportsReferenceDemoAnd": { "zh": "Music v2 / v2.5 \u53EF\u5207\u6362\u201C\u53C2\u8003 demo\u201D\u4E0E\u201C\u5C40\u90E8\u91CD\u7ED8\u201D\u3002\u4E0A\u4F20\u6216\u8FDE\u5165\u4E00\u6761\u97F3\u9891\uFF0C\u518D\u9009\u8D77\u6B62\u65F6\u95F4\u3002\u97F3\u4E50\u5206\u8F68\u5728\u6A21\u578B\u5217\u8868\u7684\u201C\u5206\u8F68\u5DE5\u5177\u201D\u4E2D\u3002\u97F3\u4E50\u4E0A\u4F20\u7684\u672C\u5730\u5927\u5C0F\u4E0A\u9650\u4E3A 100 MB\u3002", "en": "Music v2 / v2.5 supports Reference demo and Inpainting. Upload or connect audio and select start/end times. Stem separation is under Stem tools in the model list. Local music uploads are limited to 100 MB." },
  "videoScoringMusicFineTuningAndTheFull": { "zh": "\u89C6\u9891\u914D\u4E50\u3001\u97F3\u4E50\u5FAE\u8C03\u548C\u5B8C\u6574\u591A\u6BB5\u7F16\u66F2\u7F16\u8F91\u5668\u5C1A\u672A\u63A5\u5165\u3002\u65B0\u7248\u672C\u80FD\u5426\u4F7F\u7528\u67D0\u9879\u80FD\u529B\uFF0C\u4EE5\u5B98\u65B9\u63A5\u53E3\u58F0\u660E\u4E3A\u51C6\u3002", "en": "Video scoring, music fine-tuning, and the full multi-section arrangement editor are not integrated. Availability in new versions depends on the official API." },
  "viewOfficialMusicCapabilities": { "zh": "\u67E5\u770B\u5B98\u65B9\u914D\u4E50\u80FD\u529B", "en": "View official music capabilities" },
  "viewReferenceMusicAndInpaintingApiDocumentation": { "zh": "\u67E5\u770B\u53C2\u8003\u914D\u4E50\u4E0E\u5C40\u90E8\u91CD\u7ED8\u63A5\u53E3\u8BF4\u660E", "en": "View reference music and inpainting API documentation" },
  "preserveTheRecordingSContentTimingAndEmotion": { "zh": "\u4FDD\u7559\u8F93\u5165\u5F55\u97F3\u7684\u5185\u5BB9\u3001\u8282\u594F\u4E0E\u60C5\u7EEA\uFF0C\u5C06\u58F0\u97F3\u6362\u4E3A\u6240\u9009\u76EE\u6807\u97F3\u8272\u3002\u6700\u957F 5 \u5206\u949F\u300150 MB\u3002\u5EFA\u8BAE\u6E05\u6670\u7684\u5355\u4EBA\u5F55\u97F3\uFF1B\u8F93\u5165\u5F55\u97F3\u662F\u8868\u6F14\u7D20\u6750\uFF0C\u76EE\u6807\u97F3\u8272\u5728\u4E0B\u65B9\u9009\u62E9\u3002", "en": "Preserve the recording\u2019s content, timing, and emotion while changing it to the selected target voice. Up to 5 minutes and 50 MB. Clear single-speaker recordings work best. The input supplies the performance; select the target voice below." },
  "toImitateANewVoiceCreateACloned": { "zh": "\u8981\u6A21\u4EFF\u65B0\u4EBA\u7269\u7684\u58F0\u97F3\uFF0C\u5148\u5728\u914D\u97F3\u8282\u70B9\u521B\u5EFA\u514B\u9686\u97F3\u8272\uFF0C\u518D\u5230\u8FD9\u91CC\u9009\u62E9\u3002\u8F6C\u6362\u6309\u5B98\u65B9\u7528\u91CF\u8BA1\u8D39\u3002", "en": "To imitate a new voice, create a cloned voice in a speech node first, then select it here. Conversion is billed at official usage rates." },
  "officialVoiceConversionDocumentation": { "zh": "\u5B98\u65B9\u58F0\u97F3\u8F6C\u6362\u8BF4\u660E", "en": "Official voice conversion documentation" },
  "separateMusicInto2Or6StemsEach": { "zh": "\u5C06\u4E00\u9996\u97F3\u4E50\u62C6\u6210 2 \u8F68\u6216 6 \u8F68\u3002\u6BCF\u6761\u97F3\u8F68\u4F1A\u4FDD\u5B58\u4E3A\u72EC\u7ACB\u97F3\u9891\u8282\u70B9\uFF0C\u53EF\u7EE7\u7EED\u8FDE\u7EBF\u3001\u8BD5\u542C\u6216\u4E0B\u8F7D\u3002\u5206\u8F68\u4F7F\u7528\u4E13\u7528\u63A5\u53E3\uFF0C\u4E0D\u9700\u8981\u9009\u62E9\u914D\u97F3 V4\u3002", "en": "Separate music into 2 or 6 stems. Each stem is saved as an independent audio node for connecting, previewing, or downloading. A dedicated API handles separation; speech V4 is not required." },
  "stemSeparationIsPaidProcessingLongerAudioMay": { "zh": "\u5206\u8F68\u4E3A\u4ED8\u8D39\u5904\u7406\uFF0C\u8F83\u957F\u97F3\u9891\u53EF\u80FD\u9700\u8981\u6570\u5206\u949F\u3002\u672C\u5730\u6587\u4EF6\u4E0A\u9650 100 MB\uFF1B\u5B9E\u9645\u989D\u5EA6\u4E0E\u6743\u9650\u4EE5\u8D26\u53F7\u4E3A\u51C6\u3002", "en": "Stem separation is paid processing; longer audio may take several minutes. Local files are limited to 100 MB. Actual limits and access depend on your account." },
  "officialStemSeparationApiDocumentation": { "zh": "\u5B98\u65B9\u5206\u8F68\u63A5\u53E3\u8BF4\u660E", "en": "Official stem separation API documentation" },
  "voiceSource": { "zh": "\u58F0\u97F3\u6765\u6E90", "en": "Voice source" },
  "existingVoice": { "zh": "\u5DF2\u6709\u97F3\u8272", "en": "Existing voice" },
  "cloneAVoice": { "zh": "\u514B\u9686\u58F0\u97F3", "en": "Clone a voice" },
  "voice2": { "zh": "\u97F3\u8272\u300C", "en": "Voice \u201C" },
  "createdAwaitingWebsiteVerificationAfterVerificationRefreshVoices": { "zh": "\u5DF2\u521B\u5EFA\uFF0C\u7B49\u5F85\u5B98\u7F51\u9A8C\u8BC1\u3002\u9A8C\u8BC1\u540E\u5237\u65B0\u97F3\u8272\u5E76\u624B\u52A8\u9009\u62E9\u3002", "en": "created; awaiting website verification. After verification, refresh voices and select it manually." },
  "createdAndAvailableInTheVoiceList": { "zh": "\u5DF2\u521B\u5EFA\uFF0C\u53EF\u5728\u97F3\u8272\u5217\u8868\u4E2D\u4F7F\u7528\u3002", "en": "created and available in the voice list." },
  "completeVoiceVerificationOnTheWebsite": { "zh": "\u524D\u5F80\u5B98\u7F51\u5B8C\u6210\u58F0\u97F3\u9A8C\u8BC1", "en": "Complete voice verification on the website" },
  "inputAudio2": { "zh": "\u8F93\u5165\u97F3\u9891{{value1}}", "en": "Input audio{{value1}}" },
  "connectAnAudioNodeOrUploadAFile": { "zh": "\u8FDE\u63A5\u753B\u5E03\u4E0A\u7684\u97F3\u9891\u8282\u70B9\uFF0C\u6216\u5728\u4E0B\u65B9\u8F93\u5165\u97F3\u9891\u69FD\u4E0A\u4F20\u6587\u4EF6\u3002\u8FDE\u7EBF\u548C\u8BD5\u542C\u4E0D\u4F1A\u8C03\u7528\u4ED8\u8D39 API\u3002", "en": "Connect an audio node or upload a file in the input audio slot below. Connecting and previewing do not call a paid API." },
  "previewInputAudio": { "zh": "\u8F93\u5165\u97F3\u9891\u8BD5\u542C", "en": "Preview input audio" },
  "startSeconds": { "zh": "\u5F00\u59CB\uFF08\u79D2\uFF09", "en": "Start (seconds)" },
  "selectionStartSeconds": { "zh": "\u9009\u533A\u5F00\u59CB\uFF08\u79D2\uFF09", "en": "Selection start (seconds)" },
  "endSeconds": { "zh": "\u7ED3\u675F\uFF08\u79D2\uFF09", "en": "End (seconds)" },
  "selectionEndSeconds": { "zh": "\u9009\u533A\u7ED3\u675F\uFF08\u79D2\uFF09", "en": "Selection end (seconds)" },
  "previewSelection": { "zh": "\u8BD5\u542C\u9009\u533A", "en": "Preview selection" },
  "referenceClipsMustBe00530Seconds": { "zh": "\u53C2\u8003\u7247\u6BB5 0.05\u201330 \u79D2\uFF0C\u7528\u4E8E\u5F15\u5BFC\u97F3\u4E50\u7279\u5F81\uFF1B\u8F93\u51FA\u65F6\u957F\u5728\u4E0B\u65B9\u9009\u62E9\u3002", "en": "Reference clips must be 0.05\u201330 seconds and guide musical characteristics. Choose output duration below." },
  "inpaintingSelectionsMustBeAtLeast3Seconds": { "zh": "\u91CD\u7ED8\u9009\u533A\u81F3\u5C11 3 \u79D2\uFF0C\u539F\u66F2\u6700\u957F 10 \u5206\u949F\u3002\u66FF\u6362\u7247\u6BB5\u6CBF\u7528\u9009\u533A\u65F6\u957F\uFF0C\u5176\u4F59\u7247\u6BB5\u4FDD\u7559\uFF1B\u7ED3\u679C\u53E6\u5B58\u4E3A\u65B0\u97F3\u9891\u3002", "en": "Inpainting selections must be at least 3 seconds; the original track can be up to 10 minutes. The replacement uses the selected duration and preserves other sections. Results are saved as new audio." },
  "lyricsSectionInstructionsOptional": { "zh": "\u6B4C\u8BCD / \u6BB5\u843D\u6307\u4EE4\uFF08\u53EF\u7A7A\uFF09", "en": "Lyrics / section instructions (optional)" },
  "upTo30Lines200CharactersPerLine": { "zh": "\u6700\u591A 30 \u884C\uFF0C\u6BCF\u884C 200 \u5B57", "en": "Up to 30 lines, 200 characters per line" },
  "lyricsSectionInstructions": { "zh": "\u6B4C\u8BCD / \u6BB5\u843D\u6307\u4EE4", "en": "Lyrics / section instructions" },
  "instrumentalEnterSectionNamesLyricsOrPerformanceInstructions": { "zh": "[Instrumental]\n\u53EF\u586B\u5199\u6BB5\u843D\u540D\u79F0\u3001\u6B4C\u8BCD\u6216\u6F14\u594F\u6307\u4EE4", "en": "[Instrumental] Enter section names, lyrics, or performance instructions" },
  "enterCommaSeparatedStyleMoodAndInstrumentsIn": { "zh": "\u98CE\u683C\u3001\u60C5\u7EEA\u3001\u4E50\u5668\u586B\u5728\u4E0B\u65B9\u914D\u4E50\u63CF\u8FF0\u4E2D\uFF0C\u9017\u53F7\u5206\u9694\uFF1B\u5B98\u65B9\u5EFA\u8BAE\u82F1\u6587\u98CE\u683C\u8BCD\u3002\u9700\u8981\u7EAF\u97F3\u4E50\u65F6\u53EF\u586B [Instrumental] \u5E76\u63CF\u8FF0\u65E0\u4EBA\u58F0\uFF0C\u4F46\u7F16\u66F2\u6A21\u5F0F\u6CA1\u6709\u201C\u5F3A\u5236\u7EAF\u97F3\u4E50\u201D\u53C2\u6570\u3002", "en": "Enter comma-separated style, mood, and instruments in the music description below; official guidance recommends English style terms. For instrumental music, use [Instrumental] and describe no vocals, but arrangement mode has no forced-instrumental parameter." },
  "thisOperationCostsMoneyInitialFullFileUpload": { "zh": "\u6267\u884C\u4F1A\u4EA7\u751F\u8D39\u7528\uFF1A\u9996\u6B21\u4E0A\u4F20\u6574\u6BB5\u7D20\u6750 + \u751F\u6210\u97F3\u4E50\u3002\u540C\u9879\u76EE\u3001\u540C\u5BC6\u94A5\u4E0B\u6210\u529F\u4E0A\u4F20\u7684\u7D20\u6750\u4F1A\u590D\u7528\u3002", "en": "This operation costs money: initial full-file upload plus music generation. Successfully uploaded assets are reused in the same project with the same key." },
  "uploadFeesAndCopyrightChecks": { "zh": "\u4E0A\u4F20\u8D39\u7528\u4E0E\u7248\u6743\u68C0\u67E5", "en": "Upload fees and copyright checks" },
  "theEntireFileIsUploadedTheSelectionDefines": { "zh": "\u672C\u6D41\u7A0B\u4E0A\u4F20\u6574\u4E2A\u6587\u4EF6\uFF0C\u9009\u533A\u53EA\u51B3\u5B9A\u53C2\u8003\u6216\u91CD\u7ED8\u7684\u8303\u56F4\u3002\u5B98\u65B9\u6309\u751F\u6210\u97F3\u4E50\u7684\u6807\u51C6\u6536\u53D6\u4E0A\u4F20\u8D39\u7528\uFF1B\u7248\u6743\u68C0\u67E5\u4E0D\u901A\u8FC7\u7684\u4E0A\u4F20\u4ECD\u53EF\u80FD\u6536\u53D6\u4E00\u534A\u8D39\u7528\u3002\u8BF7\u4F7F\u7528\u6709\u6743\u5904\u7406\u7684\u7D20\u6750\u3002", "en": "The entire file is uploaded; the selection defines only the reference or inpainting range. Uploads are charged at music generation rates; uploads failing copyright checks may still incur half the fee. Use media you are authorized to process." },
  "tab": { "zh": "Tab", "en": "Tab" },
  "enterSpeechDialogueFirst": { "zh": "\u8BF7\u5148\u8F93\u5165\u914D\u97F3\u53F0\u8BCD\u3002", "en": "Enter speech dialogue first." },
  "musicDescription": { "zh": "\u914D\u4E50\u63CF\u8FF0", "en": "Music description" },
  "speechDialogue": { "zh": "\u914D\u97F3\u53F0\u8BCD", "en": "Speech dialogue" },
  "convertVoice": { "zh": "\u8F6C\u6362\u58F0\u97F3", "en": "Convert voice" },
  "separateStems": { "zh": "\u5206\u79BB\u97F3\u8F68", "en": "Separate stems" },
  "generateMusic": { "zh": "\u751F\u6210\u914D\u4E50", "en": "Generate music" },
  "generateSpeech": { "zh": "\u751F\u6210\u914D\u97F3", "en": "Generate speech" },
  "keepYourEditsOrUseTheMarkdownPrompts": { "zh": "\u4FDD\u7559\u4FEE\u6539\uFF0C\u8FD8\u662F\u4F7F\u7528 MD \u63D0\u793A\u8BCD\uFF1F", "en": "Keep your edits or use the Markdown prompts?" },
  "nodesHaveManualEditsOrLackPreviousSync": { "zh": "{{value1}} \u4E2A\u8282\u70B9\u6709\u624B\u52A8\u4FEE\u6539\uFF0C\u6216\u7F3A\u5C11\u65E7\u7248\u540C\u6B65\u8BB0\u5F55\uFF1A{{value2}}\u3002\u672A\u4FEE\u6539\u7684\u8282\u70B9\u5DF2\u7ECF\u540C\u6B65\u3002\u8986\u76D6\u5C06\u66FF\u6362\u4E0A\u8FF0\u8282\u70B9\u7684\u63D0\u793A\u8BCD\u3002", "en": "{{value1}} nodes have manual edits or lack previous sync records: {{value2}}. Unmodified nodes are already synchronized. Overwriting replaces prompts in the listed nodes." },
  "overwriteWithMarkdown": { "zh": "\u7528 MD \u8986\u76D6", "en": "Overwrite with Markdown" },
  "keepMyEdits": { "zh": "\u4FDD\u7559\u6211\u7684\u4FEE\u6539", "en": "Keep my edits" },
  "sourcePromptsForNodesWereDeletedOrRenamed": { "zh": "{{value1}} \u4E2A\u8282\u70B9\u7684\u6765\u6E90\u63D0\u793A\u8BCD\u5DF2\u5220\u9664\u6216\u6539\u540D\uFF0C\u5DF2\u4FDD\u7559\u8282\u70B9\u5185\u5BB9\u3002", "en": "Source prompts for {{value1}} nodes were deleted or renamed. Node content is preserved." },
  "theCurrentModeOfTheSelectedModelDoes": { "zh": "\u6240\u9009\u6A21\u578B\u7684\u5F53\u524D\u6A21\u5F0F\u672A\u58F0\u660E\u652F\u6301 {{value1}}\uFF0C\u8BF7\u66F4\u6362\u6A21\u578B\u6216\u753B\u5E45\u3002\u6CA1\u6709\u521B\u5EFA\u6216\u4FEE\u6539\u8282\u70B9\u3002", "en": "The current mode of the selected model does not declare support for {{value1}}. Change the model or aspect ratio. No nodes were created or changed." },
  "updateTheModelAndAspectRatioOfExisting": { "zh": "\u66F4\u65B0\u5DF2\u6709\u8282\u70B9\u7684\u6A21\u578B\u548C\u753B\u5E45\uFF1F", "en": "Update the model and aspect ratio of existing nodes?" },
  "nodesAlreadyExistUpdateTheirModelToAnd": { "zh": "{{value1}} \u4E2A\u8282\u70B9\u5DF2\u5B58\u5728\u3002\u662F\u5426\u5C06\u5B83\u4EEC\u7684\u6A21\u578B\u66F4\u65B0\u4E3A {{value2}}\uFF0C\u753B\u5E45\u66F4\u65B0\u4E3A {{value3}}\uFF1F\u63D0\u793A\u8BCD\u548C\u5DF2\u6709\u751F\u6210\u7ED3\u679C\u4E0D\u4F1A\u6539\u53D8\uFF0C\u5176\u4ED6\u751F\u6210\u53C2\u6570\u4F1A\u6309\u65B0\u6A21\u578B\u91CD\u65B0\u521D\u59CB\u5316\u3002", "en": "{{value1}} nodes already exist. Update their model to {{value2}} and aspect ratio to {{value3}}? Prompts and existing results remain unchanged; other generation parameters reset for the new model." },
  "updateModelAndAspectRatio": { "zh": "\u66F4\u65B0\u6A21\u578B\u548C\u753B\u5E45", "en": "Update model and aspect ratio" },
  "keepExistingSettings": { "zh": "\u4FDD\u7559\u5DF2\u6709\u8BBE\u7F6E", "en": "Keep existing settings" },
  "theActualModesOfNodesDoNotSupport": { "zh": "{{value1}} \u4E2A\u8282\u70B9\u7684\u5B9E\u9645\u6A21\u5F0F\u4E0D\u652F\u6301\u6240\u9009\u753B\u5E45\uFF0C\u5DF2\u4FDD\u7559\u5176\u8BBE\u7F6E\u3002", "en": "The actual modes of {{value1}} nodes do not support the selected aspect ratio. Their settings are preserved." },
  "updatedModelAndAspectRatioForExistingNodes": { "zh": "\u5DF2\u66F4\u65B0 {{value1}} \u4E2A\u5DF2\u6709\u8282\u70B9\u7684\u6A21\u578B\u548C\u753B\u5E45\uFF0C\u63D0\u793A\u8BCD\u4FDD\u6301\u4E0D\u53D8\u3002", "en": "Updated model and aspect ratio for {{value1}} existing nodes. Prompts are unchanged." },
  "nodeType": { "zh": "\u8282\u70B9\u7C7B\u578B", "en": "Node type" },
  "videoNode": { "zh": "\u89C6\u9891\u8282\u70B9", "en": "Video node" },
  "imageNode": { "zh": "\u56FE\u7247\u8282\u70B9", "en": "Image node" },
  "defaultModel": { "zh": "\u9ED8\u8BA4\u6A21\u578B", "en": "Default model" },
  "noAvailableModels": { "zh": "\u6682\u65E0\u53EF\u7528\u6A21\u578B", "en": "No available models" },
  "sharedAspectRatio": { "zh": "\u7EDF\u4E00\u753B\u5E45", "en": "Shared aspect ratio" },
  "markdownVideoResolution": { "zh": "\u89C6\u9891\u5206\u8FA8\u7387", "en": "Video resolution" },
  "markdownModelDefault": { "zh": "\u6A21\u578B\u9ED8\u8BA4", "en": "Model default" },
  "markdownUpdateSettingsTitle": { "zh": "\u66F4\u65B0\u5DF2\u6709\u8282\u70B9\u7684\u751F\u6210\u8BBE\u7F6E\uFF1F", "en": "Update generation settings on existing nodes?" },
  "markdownUpdateSettings": { "zh": "\u66F4\u65B0\u751F\u6210\u8BBE\u7F6E", "en": "Update settings" },
  "markdownUpdateVideoSettings": { "zh": "\u5C06 {{count}} \u4E2A\u5DF2\u6709\u8282\u70B9\u8BBE\u4E3A {{model}}\uFF0C\u753B\u5E45 {{ratio}}\uFF0C\u5206\u8FA8\u7387 {{resolution}}\u3002\u65F6\u957F\u6309\u5404\u8282\u70B9\u6807\u9898\u4E2D\u7684\u79D2\u6570\u8BBE\u7F6E\uFF0C\u5176\u4ED6\u751F\u6210\u53C2\u6570\u91C7\u7528\u6A21\u578B\u9ED8\u8BA4\u503C\u3002", "en": "Apply {{model}}, {{ratio}}, and resolution {{resolution}} to {{count}} existing nodes? Each title sets the duration when it specifies seconds. Other generation settings use the model defaults." },
  "markdownUnsupportedSettings": { "zh": "\u5F53\u524D\u6A21\u578B\u6A21\u5F0F\u4E0D\u652F\u6301 {{settings}}\uFF0C\u8BF7\u8C03\u6574\u751F\u6210\u8BBE\u7F6E\u3002", "en": "The current model mode does not support {{settings}}. Choose different generation settings." },
  "markdownUpdatedSettings": { "zh": "\u5DF2\u66F4\u65B0 {{count}} \u4E2A\u5DF2\u6709\u8282\u70B9\u7684\u751F\u6210\u8BBE\u7F6E\u3002", "en": "Updated generation settings on {{count}} existing nodes." },
  "markdownSkippedSettings": { "zh": "{{count}} \u4E2A\u8282\u70B9\u7684\u5F53\u524D\u6A21\u5F0F\u4E0D\u652F\u6301\u6240\u9009\u753B\u5E45\u6216\u5206\u8FA8\u7387\uFF0C\u5DF2\u8DF3\u8FC7\u8BBE\u7F6E\u3002", "en": "Skipped settings on {{count}} nodes whose mode does not support the selected aspect ratio or resolution." },
  "markdownDurationAdjusted": { "zh": "\u5DF2\u6309\u6A21\u578B\u652F\u6301\u7684\u65F6\u957F\u8C03\u6574\uFF08{{changes}}\uFF09\u3002", "en": "Adjusted to the model\u2019s supported durations ({{changes}})." },
  "createInBulk": { "zh": "\u6279\u91CF\u521B\u5EFA", "en": "Create in bulk" },
  "processingInBackgroundQueuedWhenBusy": { "zh": "\u540E\u53F0\u5904\u7406\u4E2D\uFF08\u6709\u4EFB\u52A1\u65F6\u81EA\u52A8\u6392\u961F\uFF09\u2026", "en": "Processing in background (queued when busy)\u2026" },
  "depthVideoComplete": { "zh": "\u6DF1\u5EA6\u89C6\u9891\u5DF2\u5B8C\u6210", "en": "Depth video complete" },
  "esc": { "zh": "Esc", "en": "Esc" },
  "explanation": { "zh": "\u4E2D\u6587\u8BF4\u660E\uFF1A", "en": "Explanation: " },
  "openRoleConversation": { "zh": "\u6253\u5F00\u5C97\u4F4D\u5BF9\u8BDD", "en": "Open role conversation" },
  "token": { "zh": "Token", "en": "Token" },
  "tokens": { "zh": "{{value1}}: {{value2}} Token{{value3}}{{value4}}{{value5}}", "en": "{{value1}}: {{value2}} tokens{{value3}}{{value4}}{{value5}}" },
  "officialHermesBoard": { "zh": "Hermes \u5B98\u65B9\u770B\u677F", "en": "Official Hermes board" },
  "closeBoard": { "zh": "\u5173\u95ED\u770B\u677F", "en": "Close board" },
  "officialHermesTaskBoard": { "zh": "Hermes \u5B98\u65B9\u4EFB\u52A1\u770B\u677F", "en": "Official Hermes task board" },
  "loadingTheOfficialBoard": { "zh": "\u6B63\u5728\u52A0\u8F7D\u5B98\u65B9\u770B\u677F\u2026", "en": "Loading the official board\u2026" },
  "refreshModelsAndVoices": { "zh": "\u5237\u65B0\u6A21\u578B\u4E0E\u97F3\u8272", "en": "Refresh models and voices" },
  "refreshReadsSupportedModelsAndAccountVoicesWhile": { "zh": "\u5237\u65B0\u4F1A\u8BFB\u53D6\u53EF\u8BC6\u522B\u7684\u6A21\u578B\u548C\u8D26\u53F7\u97F3\u8272\uFF0C\u4FDD\u7559\u5DF2\u9009\u6A21\u578B\u3002\u6A21\u578B\u662F\u5426\u5141\u8BB8\u4F7F\u7528\u4ECD\u53D6\u51B3\u4E8E\u8D26\u53F7\u5957\u9910\u53CA\u5BC6\u94A5\u6743\u9650\u3002", "en": "Refresh reads supported models and account voices while preserving the selected model. Access still depends on your account plan and key permissions." },
  "uploadSamplesToCreateAClonedVoice": { "zh": "\u4E0A\u4F20\u6837\u672C\uFF0C\u521B\u5EFA\u514B\u9686\u97F3\u8272", "en": "Upload samples to create a cloned voice" },
  "manageVoicesPreviewDelete": { "zh": "\u7BA1\u7406\u97F3\u8272 \xB7 \u8BD5\u542C / \u5220\u9664", "en": "Manage voices \xB7 Preview / delete" },
  "elevenlabsVoiceManagement": { "zh": "ElevenLabs \u97F3\u8272\u7BA1\u7406", "en": "ElevenLabs voice management" },
  "voiceSlots": { "zh": "\u97F3\u8272\u540D\u989D\uFF1A{{value1}} / {{value2}}", "en": "Voice slots: {{value1}} / {{value2}}" },
  "loadingAccountVoices": { "zh": "\u6B63\u5728\u8BFB\u53D6\u8D26\u53F7\u97F3\u8272\u2026", "en": "Loading account voices\u2026" },
  "refreshVoiceList": { "zh": "\u5237\u65B0\u97F3\u8272\u5217\u8868", "en": "Refresh voice list" },
  "previewsPlayExistingAccountAudioWithoutGeneratingNew": { "zh": "\u8BD5\u542C\u64AD\u653E\u8D26\u53F7\u5DF2\u6709\u9884\u89C8\uFF0C\u4E0D\u4F1A\u751F\u6210\u65B0\u914D\u97F3\u3002\u5220\u9664\u4F1A\u5F71\u54CD\u6240\u6709\u4F7F\u7528\u8BE5\u97F3\u8272\u7684\u9879\u76EE\uFF0C\u5DF2\u7ECF\u751F\u6210\u7684\u97F3\u9891\u6587\u4EF6\u4FDD\u7559\u3002", "en": "Previews play existing account audio without generating new speech. Deleting a voice affects all projects using it; generated audio files are preserved." },
  "includeOfficialPresetVoices": { "zh": "\u540C\u65F6\u663E\u793A\u5B98\u65B9\u9884\u7F6E\u97F3\u8272", "en": "Include official preset voices" },
  "previewing": { "zh": "\u6B63\u5728\u8BD5\u542C\uFF1A", "en": "Previewing: " },
  "voicePreview": { "zh": "\u97F3\u8272\u8BD5\u542C {{value1}}", "en": "Voice preview {{value1}}" },
  "confirmDeletionOfVoice": { "zh": "\u786E\u8BA4\u5220\u9664\u97F3\u8272 {{value1}}", "en": "Confirm deletion of voice {{value1}}" },
  "confirmDeletionOf": { "zh": "\u786E\u8BA4\u5220\u9664\u300C", "en": "Confirm deletion of \u201C" },
  "thisRemovesTheVoiceFromYourElevenlabsAccount": { "zh": "\u5C06\u4ECE ElevenLabs \u8D26\u53F7\u79FB\u9664\u8BE5\u97F3\u8272\uFF0C\u65E0\u6CD5\u5728\u8FD9\u91CC\u64A4\u9500\u3002", "en": "This removes the voice from your ElevenLabs account and cannot be undone here." },
  "thisIsTheCurrentlySelectedVoiceYouWill": { "zh": "\u8FD9\u662F\u5F53\u524D\u9009\u4E2D\u7684\u97F3\u8272\uFF0C\u5220\u9664\u540E\u9700\u8981\u91CD\u65B0\u9009\u62E9\u3002", "en": "This is the currently selected voice. You will need to select another after deletion." },
  "projectsUsingItWillNoLongerBeAble": { "zh": "\u4F7F\u7528\u5B83\u7684\u9879\u76EE\u5C06\u65E0\u6CD5\u7EE7\u7EED\u7528\u8BE5\u97F3\u8272\u751F\u6210\u3002", "en": "Projects using it will no longer be able to generate with this voice." },
  "existingAudioFilesArePreserved": { "zh": "\u5DF2\u6709\u97F3\u9891\u6587\u4EF6\u4FDD\u7559\u3002", "en": "Existing audio files are preserved." },
  "deleting": { "zh": "\u6B63\u5728\u5220\u9664\u2026", "en": "Deleting\u2026" },
  "confirmVoiceDeletion": { "zh": "\u786E\u8BA4\u5220\u9664\u97F3\u8272", "en": "Confirm voice deletion" },
  "accountVoices": { "zh": "\u8D26\u53F7\u97F3\u8272\u5217\u8868", "en": "Account voices" },
  "selected3": { "zh": " \xB7 \u5F53\u524D\u9009\u4E2D", "en": "\xB7 Selected" },
  "stopPreview": { "zh": "\u505C\u6B62\u8BD5\u542C", "en": "Stop preview" },
  "preview4": { "zh": "\u8BD5\u542C", "en": "Preview" },
  "noExistingPreview": { "zh": "\u65E0\u73B0\u6210\u8BD5\u542C", "en": "No existing preview" },
  "useThisVoice": { "zh": "\u4F7F\u7528\u6B64\u97F3\u8272", "en": "Use this voice" },
  "deleteVoice": { "zh": "\u5220\u9664\u97F3\u8272 {{value1}}", "en": "Delete voice {{value1}}" },
  "no": { "zh": "\u5F53\u524D\u6CA1\u6709", "en": "No " },
  "custom": { "zh": "\u81EA\u5B9A\u4E49", "en": "Custom" },
  "voicesAvailable": { "zh": "\u97F3\u8272\u3002", "en": "voices available." },
  "manageOnTheElevenlabsWebsite": { "zh": "\u5230 ElevenLabs \u5B98\u7F51\u7BA1\u7406", "en": "Manage on the ElevenLabs website" },
  "savedLeaveBlankToKeepTheExistingKey": { "zh": "\u5DF2\u4FDD\u5B58\uFF1B\u7559\u7A7A\u4FDD\u7559\u73B0\u6709\u5BC6\u94A5", "en": "Saved; leave blank to keep the existing key" },
  "paste": { "zh": "\u7C98\u8D34 {{value1}}", "en": "Paste {{value1}}" },
  "keyWillBeRemovedOnSave": { "zh": "\u4FDD\u5B58\u540E\u79FB\u9664\u5BC6\u94A5", "en": "Key will be removed on save" },
  "newKeyPendingSave": { "zh": "\u65B0\u5BC6\u94A5\u5F85\u4FDD\u5B58", "en": "New key pending save" },
  "configured": { "zh": "\u5DF2\u914D\u7F6E", "en": "Configured" },
  "notConfigured": { "zh": "\u672A\u914D\u7F6E", "en": "Not configured" },
  "undoClear": { "zh": "\u64A4\u9500\u6E05\u9664", "en": "Undo clear" },
  "clear": { "zh": "\u6E05\u9664 {{value1}}", "en": "Clear {{value1}}" },
  "openOrFocusTheMusicWorkspace": { "zh": "\u6253\u5F00\u6216\u5524\u8D77\u97F3\u4E50\u5DE5\u4F5C\u53F0", "en": "Open or focus the music workspace" },
  "musicOpenOrFocusTheStandaloneWindow": { "zh": "\u97F3\u4E50 \xB7 \u6253\u5F00\u6216\u5524\u8D77\u72EC\u7ACB\u7A97\u53E3", "en": "Music \xB7 Open or focus the standalone window" },
  "musicWorkspace": { "zh": "\u97F3\u4E50\u5DE5\u4F5C\u53F0", "en": "Music workspace" },
  "musicAnalysisUsesTheMainAppSClient": { "zh": "\u97F3\u4E50\u5206\u6790\u590D\u7528\u4E3B\u7A0B\u5E8F\u7684\u5BA2\u6237\u7AEF\u767B\u5F55\u6216 API\uFF1B\u751F\u6210\u97F3\u9891\u4F7F\u7528 ElevenLabs\u3002", "en": "Music analysis uses the main app\u2019s client sign-in or API. Audio generation uses ElevenLabs." },
  "musicAnalysisAndPrompts": { "zh": "\u97F3\u4E50\u5206\u6790\u4E0E\u63D0\u793A\u8BCD", "en": "Music analysis and prompts" },
  "musicAnalysisSource": { "zh": "\u97F3\u4E50\u5206\u6790\u6765\u6E90", "en": "Music analysis source" },
  "followMainAppDefault": { "zh": "\u8DDF\u968F\u4E3B\u7A0B\u5E8F\uFF08\u9ED8\u8BA4\uFF09", "en": "Follow main app (default)" },
  "chooseAConnectedClientOrApi": { "zh": "\u6307\u5B9A\u5DF2\u8FDE\u63A5\u7684\u5BA2\u6237\u7AEF\u6216 API", "en": "Choose a connected client or API" },
  "customApi": { "zh": "\u81EA\u5B9A\u4E49 API", "en": "Custom API" },
  "usesTheMainAppSDefaultTextModel": { "zh": "\u4F7F\u7528\u4E3B\u7A0B\u5E8F\u9ED8\u8BA4\u6587\u5B57\u6A21\u578B\uFF0C\u5305\u62EC\u5DF2\u7ECF\u767B\u5F55\u7684\u5BA2\u6237\u7AEF\uFF0C\u65E0\u9700\u91CD\u590D\u767B\u5F55\u3002", "en": "Uses the main app\u2019s default text model, including signed-in clients, without signing in again." },
  "dedicatedMusicClientOrApi": { "zh": "\u97F3\u4E50\u4E13\u7528\u5BA2\u6237\u7AEF\u6216 API", "en": "Dedicated music client or API" },
  "chooseSource": { "zh": "\u9009\u62E9\u6765\u6E90", "en": "Choose source" },
  "dedicatedMusicAnalysisModel": { "zh": "\u97F3\u4E50\u4E13\u7528\u5206\u6790\u6A21\u578B", "en": "Dedicated music analysis model" },
  "followClient": { "zh": "\u8DDF\u968F\u5BA2\u6237\u7AEF \xB7 {{value1}}", "en": "Follow client \xB7 {{value1}}" },
  "usedOnlyForMusicAnalysisYouCanAlso": { "zh": "\u4EC5\u7528\u4E8E\u97F3\u4E50\u5206\u6790\u3002\u4E5F\u53EF\u4EE5\u5728\u97F3\u4E50\u5DE5\u4F5C\u53F0\u91CC\u9009\u62E9\u5E76\u5237\u65B0\u6A21\u578B\u3002", "en": "Used only for music analysis. You can also select and refresh models in the music workspace." },
  "usedOnlyForMusicAnalysisSwitchToFollow": { "zh": "\u53EA\u7528\u4E8E\u97F3\u4E50\u5206\u6790\uFF1B\u5207\u56DE\u300C\u8DDF\u968F\u4E3B\u7A0B\u5E8F\u300D\u53EF\u6062\u590D\u5171\u4EAB\u8BBE\u7F6E\u3002", "en": "Used only for music analysis. Switch to Follow main app to restore shared settings." },
  "customScriptAnalysisApiType": { "zh": "\u81EA\u5B9A\u4E49\u5267\u672C\u5206\u6790\u63A5\u53E3\u7C7B\u578B", "en": "Custom script analysis API type" },
  "openaiCompatibleIncludingDeepseek": { "zh": "OpenAI Compatible\uFF08\u542B DeepSeek\uFF09", "en": "OpenAI Compatible (including DeepSeek)" },
  "customScriptAnalysisApiUrl": { "zh": "\u81EA\u5B9A\u4E49\u5267\u672C\u5206\u6790 API \u5730\u5740", "en": "Custom script analysis API URL" },
  "forExampleHttpsApiDeepseekComV1": { "zh": "\u4F8B\u5982 https://api.deepseek.com/v1", "en": "For example: https://api.deepseek.com/v1" },
  "customScriptAnalysisModelName": { "zh": "\u81EA\u5B9A\u4E49\u5267\u672C\u5206\u6790\u6A21\u578B\u540D\u79F0", "en": "Custom script analysis model name" },
  "forExampleDeepseekChat": { "zh": "\u4F8B\u5982 deepseek-chat", "en": "For example: deepseek-chat" },
  "customScriptAnalysisApiKey": { "zh": "\u81EA\u5B9A\u4E49\u5267\u672C\u5206\u6790 API Key", "en": "Custom script analysis API key" },
  "elevenlabsAiMusicGeneration": { "zh": "ElevenLabs \xB7 AI \u97F3\u4E50\u751F\u6210", "en": "ElevenLabs \xB7 AI music generation" },
  "savingSynchronizesToModelApiConnectionsSoCanvas": { "zh": "\u4FDD\u5B58\u540E\u4F1A\u81EA\u52A8\u540C\u6B65\u5230\u300C\u6A21\u578B API \u63A5\u5165\u300D\uFF0C\u753B\u5E03\u53EF\u76F4\u63A5\u4F7F\u7528\u914D\u4E50\u6A21\u578B\uFF0C\u65E0\u9700\u91CD\u590D\u586B\u5199\u3002\u914D\u97F3\u4E0E\u514B\u9686\u97F3\u8272\u53EF\u901A\u8FC7\u4E0B\u65B9\u5237\u65B0\u8BFB\u53D6\u3002", "en": "Saving synchronizes to Model API connections so canvas music models work without re-entering credentials. Refresh below to load speech and cloned voices." },
  "open": { "zh": "\u6253\u5F00", "en": "Open" },
  "elevenlabsApiKeysPage": { "zh": "ElevenLabs \u5B98\u7F51 API Keys", "en": "ElevenLabs API Keys page" },
  "thenRegisterOrSignIn": { "zh": "\uFF0C\u6CE8\u518C\u6216\u767B\u5F55\u3002", "en": ", then register or sign in." },
  "openDevelopersApiKeysInTheLeftSidebar": { "zh": "\u8FDB\u5165\u5DE6\u4FA7 Developers \u2192 API Keys\uFF0C\u521B\u5EFA\u5BC6\u94A5\u5E76\u542F\u7528 Music \u8BBF\u95EE\u6743\u9650\u3002", "en": "Open Developers \u2192 API Keys in the left sidebar, create a key, and enable Music access." },
  "copyTheCompleteApiKeyShownAtCreation": { "zh": "\u590D\u5236\u521B\u5EFA\u65F6\u663E\u793A\u7684\u5B8C\u6574 API Key\uFF0C\u7C98\u8D34\u5230\u4E0B\u65B9\u5E76\u4FDD\u5B58\u3002", "en": "Copy the complete API key shown at creation, paste it below, and save." },
  "musicApiRequiresAPaidAccountSupportingMusic": { "zh": "Music API \u9700\u8981\u652F\u6301\u97F3\u4E50\u751F\u6210\u7684\u4ED8\u8D39\u8D26\u53F7\u3002\u53EF\u67E5\u770B", "en": "Music API requires a paid account supporting music generation. See " },
  "officialMusicApiDocumentation": { "zh": "\u5B98\u65B9\u97F3\u4E50 API \u8BF4\u660E", "en": "official Music API documentation" },
  "elevenlabsApiKey": { "zh": "ElevenLabs API Key", "en": "ElevenLabs API Key" },
  "musicModelVersionUsuallyNoChangeNeeded": { "zh": "\u97F3\u4E50\u751F\u6210\u7248\u672C\uFF08\u901A\u5E38\u65E0\u9700\u4FEE\u6539\uFF09", "en": "Music model version (usually no change needed)" },
  "thisIsTheModelVersionElevenlabsUsesTo": { "zh": "\u8FD9\u662F ElevenLabs \u7528\u6765\u751F\u6210\u97F3\u9891\u7684\u6A21\u578B\u7248\u672C\uFF0C\u7531\u7F51\u7AD9\u63D0\u4F9B\uFF0C\u65E0\u9700\u7533\u8BF7\u53E6\u4E00\u628A\u5BC6\u94A5\uFF0C\u4E5F\u65E0\u9700\u4E0B\u8F7D\u5230\u672C\u673A\u3002", "en": "This is the model version ElevenLabs uses to generate audio. It is provided by the service; no extra key or local download is required." },
  "elevenlabsMusicModelVersion": { "zh": "ElevenLabs \u97F3\u4E50\u751F\u6210\u7248\u672C", "en": "ElevenLabs music model version" },
  "elevenMusicV2Recommended": { "zh": "Eleven Music v2\uFF08\u63A8\u8350\uFF09", "en": "Eleven Music v2 (recommended)" },
  "elevenMusicV1Legacy": { "zh": "Eleven Music v1\uFF08\u65E7\u7248\uFF09", "en": "Eleven Music v1 (legacy)" },
  "connectedToTheModelCatalogSelectElevenlabsMusic": { "zh": "\u5DF2\u63A5\u5165\u6A21\u578B\u76EE\u5F55\uFF0C\u53EF\u5728\u753B\u5E03\u58F0\u97F3\u8282\u70B9\u9009\u62E9 ElevenLabs \u914D\u4E50\u6216\u914D\u97F3\u3002", "en": "Connected to the model catalog. Select ElevenLabs music or speech in canvas audio nodes." },
  "savingTheElevenlabsKeyConnectsItToThe": { "zh": "\u4FDD\u5B58 ElevenLabs \u5BC6\u94A5\u540E\u81EA\u52A8\u63A5\u5165\u6A21\u578B\u76EE\u5F55\u3002", "en": "Saving the ElevenLabs key connects it to the model catalog automatically." },
  "freesoundAudioAssetSearchOptional": { "zh": "Freesound \xB7 \u97F3\u9891\u7D20\u6750\u641C\u7D22\uFF08\u53EF\u9009\uFF09", "en": "Freesound \xB7 Audio asset search (optional)" },
  "freesoundIsAnExternalSourceForSoundEffects": { "zh": "Freesound \u662F\u63D0\u4F9B\u97F3\u6548\u3001\u73AF\u5883\u58F0\u548C\u97F3\u4E50\u7247\u6BB5\u7684\u5916\u90E8\u7D20\u6750\u7F51\u7AD9\u3002\u6B64\u5BC6\u94A5\u4EC5\u7528\u4E8E\u81EA\u52A8\u641C\u7D22\u548C\u83B7\u53D6\u8BD5\u542C\u7D20\u6750\uFF1B\u65E0\u9700\u6B64\u5BC6\u94A5\u4E5F\u80FD\u6253\u5F00\u7F51\u7AD9\u624B\u52A8\u6311\u9009\u3002", "en": "Freesound is an external source for sound effects, ambience, and music clips. This key is used only for automatic search and previews; you can browse the website manually without it." },
  "freesoundApiCredentialsPage": { "zh": "Freesound \u5B98\u65B9 API \u51ED\u8BC1\u7533\u8BF7\u9875", "en": "Freesound API credentials page" },
  "requestApiCredentialsAndCopyTheClientSecret": { "zh": "\u7533\u8BF7 API \u51ED\u8BC1\uFF0C\u590D\u5236\u300CClient secret / Api key\u300D\u4E00\u680F\u7684\u503C\u3002", "en": "Request API credentials and copy the Client secret / Api key value." },
  "pasteItBelowAndSaveDoNotEnter": { "zh": "\u7C98\u8D34\u5230\u4E0B\u65B9\u5E76\u4FDD\u5B58\u3002\u4E0D\u8981\u586B\u5199 Client ID\u3001ElevenLabs \u6216\u901A\u7528\u6A21\u578B\u7684\u5BC6\u94A5\u3002", "en": "Paste it below and save. Do not enter a Client ID, ElevenLabs key, or general model API key." },
  "freesoundApiKey": { "zh": "Freesound API Key", "en": "Freesound API Key" },
  "usageRightsDependOnTheLicenseOnEach": { "zh": "\u7D20\u6750\u4F7F\u7528\u8303\u56F4\u4EE5\u5404\u97F3\u9891\u6765\u6E90\u9875\u7684\u8BB8\u53EF\u4E3A\u51C6\u3002", "en": "Usage rights depend on the license on each audio source page." },
  "legacyMusicSettingsReferenceAGeneralProviderEnter": { "zh": "\u65E7\u7248\u97F3\u4E50\u8BBE\u7F6E\u5F15\u7528\u4E86\u901A\u7528\u670D\u52A1\u5546\u3002\u8BF7\u5728\u4E0A\u65B9\u91CD\u65B0\u586B\u5199 ElevenLabs / Freesound \u5404\u81EA\u7F51\u7AD9\u7684\u5BC6\u94A5\u3002", "en": "Legacy music settings reference a general provider. Enter separate ElevenLabs and Freesound keys above." },
  "browseQuduoduoOnItsWebsiteThenImportDownloaded": { "zh": "\u66F2\u591A\u591A\u76EE\u524D\u901A\u8FC7\u7F51\u7AD9\u6311\u9009\uFF0C\u4E0B\u8F7D\u540E\u53EF\u4ECE\u672C\u5730\u97F3\u4E50\u5E93\u5BFC\u5165\u3002", "en": "Browse Quduoduo on its website, then import downloaded audio from the local music library." },
  "saving": { "zh": "\u6B63\u5728\u4FDD\u5B58\u2026", "en": "Saving\u2026" },
  "saveMusicSettings": { "zh": "\u4FDD\u5B58\u97F3\u4E50\u8BBE\u7F6E", "en": "Save music settings" },
  "loadingMusicSettings": { "zh": "\u6B63\u5728\u8BFB\u53D6\u97F3\u4E50\u8BBE\u7F6E\u2026", "en": "Loading music settings\u2026" },
  "reloadMusicSettings": { "zh": "\u91CD\u65B0\u8BFB\u53D6\u97F3\u4E50\u8BBE\u7F6E", "en": "Reload music settings" },
  "instantCloningUse12MinutesOfClear": { "zh": "\u5373\u65F6\u514B\u9686\uFF1A\u5EFA\u8BAE 1\u20132 \u5206\u949F\u6E05\u6670\u5355\u4EBA\u4EBA\u58F0\uFF0C\u4FDD\u6301\u8BED\u6C14\u4E0E\u97F3\u91CF\u4E00\u81F4\uFF0C\u65E0\u80CC\u666F\u97F3\u4E50\u3001\u566A\u58F0\u548C\u6DF7\u54CD\u3002\u63A8\u8350 MP3 192 kbps \u4EE5\u4E0A\uFF1B\u5F55\u97F3\u8D28\u91CF\u6BD4\u6587\u4EF6\u683C\u5F0F\u66F4\u91CD\u8981\u3002", "en": "Instant cloning: use 1\u20132 minutes of clear single-speaker audio with consistent tone and volume, without background music, noise, or reverb. MP3 at 192 kbps or higher is recommended; recording quality matters more than file format." },
  "voiceName": { "zh": "\u97F3\u8272\u540D\u79F0", "en": "Voice name" },
  "connectedCloneSamples": { "zh": "\u8FDE\u7EBF\u514B\u9686\u6837\u672C", "en": "Connected clone samples" },
  "connectedSample": { "zh": "\u8FDE\u7EBF\u6837\u672C {{value1}}", "en": "Connected sample {{value1}}" },
  "addAudioSample": { "zh": "+ \u6DFB\u52A0\u58F0\u97F3\u6837\u672C", "en": "+ Add audio sample" },
  "audioSamples": { "zh": "\u58F0\u97F3\u6837\u672C", "en": "Audio samples" },
  "checkingSampleDuration": { "zh": "\u6B63\u5728\u68C0\u6D4B\u6837\u672C\u65F6\u957F\u2026", "en": "Checking sample duration\u2026" },
  "samplesSeconds": { "zh": "{{value1}} \u4E2A\u6837\u672C \xB7 {{value2}} \u79D2{{value3}}", "en": "{{value1}} samples \xB7 {{value2}} seconds{{value3}}" },
  "forCleanRecordingsTurnOffNoiseRemovalTo": { "zh": "\u5E72\u51C0\u5F55\u97F3\u53EF\u5173\u95ED\u964D\u566A\uFF0C\u4EE5\u4FDD\u7559\u539F\u58F0\u7EC6\u8282", "en": "For clean recordings, turn off noise removal to preserve vocal detail" },
  "removeBackgroundNoise2": { "zh": "\u79FB\u9664\u80CC\u666F\u566A\u58F0", "en": "Remove background noise" },
  "removeBackgroundNoiseUseOnlyWhenNoiseIs": { "zh": "\u79FB\u9664\u80CC\u666F\u566A\u58F0\uFF08\u4EC5\u5728\u6709\u566A\u58F0\u65F6\u4F7F\u7528\uFF0C\u5E72\u51C0\u5F55\u97F3\u5F00\u542F\u540E\u53EF\u80FD\u53D8\u5DEE\uFF09", "en": "Remove background noise (use only when noise is present; clean recordings may sound worse)" },
  "clickingGenerateSpeechConfirmsYourVoiceCloningAuthorization": { "zh": "\u70B9\u51FB\u201C\u751F\u6210\u914D\u97F3\u201D\u5373\u786E\u8BA4\u62E5\u6709\u58F0\u97F3\u514B\u9686\u6388\u6743\uFF0C\u5E76\u540C\u610F\u4E0A\u4F20\u6837\u672C\u81F3 ElevenLabs\uFF1B\u5C06\u5148\u521B\u5EFA\u97F3\u8272\uFF0C\u518D\u751F\u6210\u914D\u97F3\u3002", "en": "Clicking Generate speech confirms your voice-cloning authorization and consent to upload samples to ElevenLabs. The voice will be created first, then used to generate speech." },
  "iHavePermissionToCloneThisVoiceAnd": { "zh": "\u6211\u6709\u6743\u514B\u9686\u8BE5\u58F0\u97F3\uFF0C\u5E76\u540C\u610F\u5C06\u6837\u672C\u4E0A\u4F20\u81F3 ElevenLabs", "en": "I have permission to clone this voice and consent to uploading samples to ElevenLabs" },
  "beforeCreating": { "zh": "\u521B\u5EFA\u524D\u8BF7\u5148\uFF1A", "en": "Before creating: " },
  "creatingVoice": { "zh": "\u6B63\u5728\u521B\u5EFA\u97F3\u8272\u2026", "en": "Creating voice\u2026" },
  "voiceCreated2": { "zh": "\u97F3\u8272\u5DF2\u521B\u5EFA", "en": "Voice created" },
  "uploadAndCreateVoiceAnyway": { "zh": "\u4ECD\u7136\u4E0A\u4F20\u5E76\u521B\u5EFA\u97F3\u8272", "en": "Upload and create voice anyway" },
  "uploadAndCreateVoice": { "zh": "\u4E0A\u4F20\u5E76\u521B\u5EFA\u97F3\u8272", "en": "Upload and create voice" },
  "checkVoicesAndAccountOnTheElevenlabsWebsite": { "zh": "\u5230 ElevenLabs \u5B98\u7F51\u68C0\u67E5\u97F3\u8272\u4E0E\u8D26\u53F7", "en": "Check voices and account on the ElevenLabs website" },
  "afterCreatingTheVoiceSelectItAndEnter": { "zh": "\u521B\u5EFA\u97F3\u8272\u540E\uFF0C\u518D\u9009\u62E9\u8BE5\u97F3\u8272\u8F93\u5165\u53F0\u8BCD\u751F\u6210\u914D\u97F3\u3002\u5982\u5B98\u65B9\u8981\u6C42\u58F0\u97F3\u9A8C\u8BC1\uFF0C\u9700\u5148\u5728\u5B98\u7F51\u5B8C\u6210\u3002", "en": "After creating the voice, select it and enter dialogue to generate speech. Complete website verification first if required." },
  "officialSampleRequirements": { "zh": "\u5B98\u65B9\u6837\u672C\u8981\u6C42", "en": "Official sample requirements" },
  "promptActions": { "zh": "\u63D0\u793A\u8BCD\u64CD\u4F5C", "en": "Prompt actions" },
  "noVideoYet": { "zh": "\u6682\u65E0\u89C6\u9891", "en": "No video yet" },
  "uploadAVideoAssetFirst": { "zh": "\u8BF7\u5148\u4E0A\u4F20\u89C6\u9891\u7D20\u6750", "en": "Upload a video asset first" },
  "deletePrompt": { "zh": "\u5220\u9664\u63D0\u793A\u8BCD", "en": "Delete prompt" },
  "deleteNodesAlreadyAddedToTheCanvasWill": { "zh": "\u786E\u5B9A\u5220\u9664\u201C{{value1}}\u201D\u5417\uFF1F\u4E0D\u4F1A\u5220\u9664\u5DF2\u9001\u5230\u753B\u5E03\u7684\u8282\u70B9\u3002", "en": "Delete \u201C{{value1}}\u201D? Nodes already added to the canvas will be preserved." },
  "deleteFailed": { "zh": "\u5220\u9664\u5931\u8D25", "en": "Delete failed" },
  "httpsExampleComProjectGit": { "zh": "https://example.com/project.git", "en": "https://example.com/project.git" },
  "libtv": { "zh": "LibTV", "en": "LibTV" },
  "oiioii": { "zh": "OiiOii", "en": "OiiOii" },
  "apiOiioiiAi": { "zh": "api.oiioii.ai", "en": "api.oiioii.ai" },
  "u4e00U9fff": { "zh": "@[\\u4e00-\\u9fff]+", "en": "@[\\u4e00-\\u9fff]+" }
};

// electron/i18n/uiText.ts
var uiMessages = { ...uiRuntime, ...uiWorkbench, ...uiCanvas, ...uiMedia };
function format(text5, values) {
  return text5.replace(/\{\{(\w+)\}\}/g, (token, name) => Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : token);
}
function sourceText(key2, values = {}) {
  return format(uiMessages[key2].zh, values);
}
var exact = new Map(Object.values(uiMessages).filter((row) => !row.zh.includes("{{")).map((row) => [row.zh, row.en]));
var escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
var templates = Object.values(uiMessages).filter((row) => row.zh.includes("{{")).map((row) => {
  const names = [];
  const pattern = row.zh.split(/(\{\{\w+\}\})/g).map((part) => {
    const match = /^\{\{(\w+)\}\}$/.exec(part);
    if (!match) return escapePattern(part);
    names.push(match[1]);
    return "([\\s\\S]*?)";
  }).join("");
  return { regex: new RegExp(`^${pattern}$`), names, english: row.en };
});

// electron/kanban/crewSubmissionCli.ts
var import_node_fs2 = __toESM(require("node:fs"));

// electron/shared/assetReferenceName.ts
var ASSET_REFERENCE_TAG_SOURCE = String.raw`@[\p{L}\p{N}（）()](?:[\p{L}\p{N}_\\/·・｜（）()-]|\.(?=[\p{L}\p{N}_\\/·・｜（）()-]))*`;
var ASSET_REFERENCE_TAG_PATTERN = new RegExp(`^${ASSET_REFERENCE_TAG_SOURCE}$`, "u");
function isAssetReferenceTag(value) {
  return typeof value === "string" && ASSET_REFERENCE_TAG_PATTERN.test(value);
}
function assetReferenceTagRegex(flags = "gu") {
  return new RegExp(ASSET_REFERENCE_TAG_SOURCE, flags);
}

// electron/kanban/crewPromptTemplate.ts
var CREW_PROMPT_TEMPLATE = "video-prompt-template/v2";
var CREW_TEMPLATE_PROSE_DEPENDENCY = /摄影指导|表演指导|美术指导|(?:根据|遵循|在)导演(?:的)?(?:基准|要求|设计)|承接(?:上|前)|上一镜|之前的表演/u;
var crewTemplateProseHasDependency = (value) => CREW_TEMPLATE_PROSE_DEPENDENCY.test(value.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, ""));
var rec = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
var rows = (value) => Array.isArray(value) ? value.map(rec) : [];
var fail = (issues, taskId, path2, message) => issues.push({ code: "creative_contract", taskId, path: path2, message });
var warn = (issues, taskId, path2, message, code = "creative_style") => issues.push({ code, taskId, path: path2, message, severity: "warning", autoRework: false });
var hasCrewPromptTemplate = (brief) => rec(brief.prompt_template).schema === CREW_PROMPT_TEMPLATE;
var required = (value, key2, issues, taskId, path2) => {
  if (typeof value[key2] !== "string" || !String(value[key2]).trim()) fail(issues, taskId, `${path2}.${key2}`, "\u672C\u680F\u76EE\u987B\u7531\u5BF9\u5E94\u89D2\u8272\u63D0\u4F9B\u5177\u4F53\u521B\u4F5C\u5185\u5BB9");
};
var authored = (value, key2, issues, taskId, path2) => {
  required(value, key2, issues, taskId, path2);
  if (typeof value[key2] === "string" && crewTemplateProseHasDependency(value[key2])) {
    warn(issues, taskId, `${path2}.${key2}`, "\u672C\u680F\u76EE\u542B\u5C97\u4F4D\u5173\u7CFB\u6216\u4F9D\u8D56\u4E0A\u4E00\u955C\u7684\u8BF4\u660E\uFF1B\u4FDD\u7559\u6700\u65B0\u4EA4\u4ED8\u5E76\u63D0\u9192");
  }
};
function validateDirectorTemplate(brief, issues, taskId) {
  const template = rec(brief.prompt_template), contexts = rows(template.contexts);
  if (template.schema !== CREW_PROMPT_TEMPLATE || !contexts.length) {
    fail(issues, taskId, "brief.prompt_template", "\u65B0\u5236\u4F5C\u987B\u7531\u5BFC\u6F14\u63D0\u4F9B video-prompt-template/v2 \u7684\u72EC\u7ACB\u5267\u60C5\u8BED\u5883\u680F\u76EE");
    return;
  }
  const seen = /* @__PURE__ */ new Set();
  for (const [index, context] of contexts.entries()) {
    const path2 = `brief.prompt_template.contexts[${index}]`;
    required(context, "context_id", issues, taskId, path2);
    authored(context, "scene_summary", issues, taskId, path2);
    if (seen.has(context.context_id)) fail(issues, taskId, path2 + ".context_id", "\u5BFC\u6F14\u8BED\u5883\u6807\u8BC6\u987B\u552F\u4E00");
    seen.add(context.context_id);
    if (!Array.isArray(context.cut_ids) || !context.cut_ids.length) fail(issues, taskId, path2 + ".cut_ids", "\u8BED\u5883\u987B\u660E\u786E\u6240\u5C5E\u53D9\u4E8B\u5206\u955C");
    for (const [group, keys] of [
      ["environment", ["air_weather", "scene_elements", "foreground_layers"]],
      ["spatial", ["positions", "axis", "eyelines"]],
      ["sound", ["continuous_ambience"]]
    ]) for (const key2 of keys) authored(rec(context[group]), key2, issues, taskId, path2 + "." + group);
    const references = rows(context.references), tags = /* @__PURE__ */ new Set();
    if (!references.length || !references.some((reference) => /^(scene|environment|环境)$/i.test(String(reference.category)) || String(reference.category).includes("\u573A\u666F"))) {
      fail(issues, taskId, path2 + ".references", "\u573A\u666F\u53C2\u8003\u5FC5\u586B\uFF1B\u4EBA\u7269\u4E0E\u9053\u5177\u6309\u5B9E\u9645\u9700\u8981\u52A8\u6001\u589E\u51CF");
    }
    for (const [i, reference] of references.entries()) {
      const refPath = `${path2}.references[${i}]`;
      for (const key2 of ["category", "description"]) required(reference, key2, issues, taskId, refPath);
      if (typeof reference.description === "string" && crewTemplateProseHasDependency(reference.description)) {
        warn(issues, taskId, refPath + ".description", "\u53C2\u8003\u8BF4\u660E\u542B\u5C97\u4F4D\u5173\u7CFB\u6216\u4F9D\u8D56\u4E0A\u4E00\u955C\uFF1B\u4FDD\u7559\u6700\u65B0\u4EA4\u4ED8\u5E76\u63D0\u9192");
      }
      if (typeof reference.tag !== "string") fail(issues, taskId, refPath + ".tag", "\u672A\u7ED1\u5B9A\u7D20\u6750\u7528\u7A7A\u5B57\u7B26\u4E32\uFF0C\u5B9E\u9645\u5F15\u7528\u586B\u5199\u771F\u5B9E\u7D20\u6750\u540D");
      if (reference.tag && (!isAssetReferenceTag(reference.tag) || reference.tag === "@\u9996\u5E27\u56FE\u7247" || tags.has(reference.tag))) {
        fail(issues, taskId, refPath + ".tag", "\u53C2\u8003\u987B\u4F7F\u7528\u552F\u4E00\u771F\u5B9E\u8D44\u4EA7\u540D\uFF1B\u9996\u5E27\u5360\u4F4D\u4E0D\u5C5E\u4E8E\u8D44\u4EA7\u6E05\u5355");
      }
      if (reference.tag && Array.isArray(brief.missing_assets) && brief.missing_assets.some((item) => String(item).includes(String(reference.tag)))) fail(issues, taskId, refPath + ".tag", "\u5F85\u5236\u4F5C\u7D20\u6750\u4E0D\u80FD\u5192\u5145\u5F53\u524D\u6709\u6548\u5F15\u7528");
      if (reference.tag) tags.add(reference.tag);
    }
  }
  if (JSON.stringify(contexts.flatMap((context) => context.cut_ids ?? [])) !== JSON.stringify(rows(brief.cut_plan).map((cut) => cut.cut_id))) {
    fail(issues, taskId, "brief.prompt_template.contexts", "\u5BFC\u6F14\u8BED\u5883\u987B\u6309\u987A\u5E8F\u8986\u76D6\u6BCF\u4E2A\u53D9\u4E8B\u5206\u955C\u4E00\u6B21");
  }
}
function validateTemplateUnit(brief, unit, issues, taskId, path2) {
  const context = rows(rec(brief.prompt_template).contexts).find((context2) => context2.context_id === unit.context_id);
  const ids = Array.isArray(unit.shot_ids) ? unit.shot_ids : [];
  if (!context || !ids.length || ids.some((id) => !Array.isArray(context.cut_ids) || !context.cut_ids.includes(id))) {
    fail(issues, taskId, path2 + ".context_id", "\u6444\u5F71\u5206\u7EC4\u987B\u5F15\u7528\u771F\u5B9E\u5BFC\u6F14\u8BED\u5883\uFF0C\u4E0D\u80FD\u8DE8\u8BED\u5883\u6216\u91CD\u5199\u5BFC\u6F14\u5168\u5C40\u680F\u76EE");
  }
  if (Object.keys(unit).some((key2) => !["shot_ids", "format_mode", "context_id", "split_reason"].includes(key2))) warn(issues, taskId, path2, "\u5206\u7EC4\u542B\u989D\u5916\u680F\u76EE\uFF1B\u7EC4\u88C5\u7EE7\u7EED\u4F7F\u7528\u5BFC\u6F14\u5168\u5C40\u680F\u76EE");
}
function validateTemplateCamera(cut, issues, taskId, path2) {
  for (const key2 of ["optics", "end_framing", "framing", "angle", "focus", "movement"]) authored(rec(cut.camera), key2, issues, taskId, path2 + ".camera");
  for (const key2 of ["lighting_effects", "lighting", "sound"]) authored(cut, key2, issues, taskId, path2);
  for (const key2 of ["foreground", "midground", "background"]) authored(rec(cut.layers), key2, issues, taskId, path2 + ".layers");
}
function validateTemplatePerformance(cut, issues, taskId, path2) {
  authored(cut, "performance", issues, taskId, path2);
  const performance = String(cut.performance ?? "");
  const quoted = [...performance.matchAll(/“([^”]*)”|‘([^’]*)’|「([^」]*)」|『([^』]*)』|"([^"\n]*)"/gu)].map((match) => match.slice(1).find(Boolean));
  const expected = rows(cut.events).filter((event) => event.dialogue).map((event) => String(event.dialogue));
  for (const dialogue of new Set(expected)) {
    if (quoted.filter((line) => line === dialogue).length !== expected.filter((line) => line === dialogue).length) warn(issues, taskId, path2 + ".performance", "\u6700\u65B0\u8868\u6F14\u6B63\u6587\u4E0E\u4E8B\u4EF6\u53F0\u8BCD\u6216\u6B21\u6570\u4E0D\u540C\uFF0C\u4FDD\u7559\u6B63\u6587\u5E76\u63D0\u9192", "creative_difference");
  }
}

// electron/kanban/crewValueNormalization.ts
function crewDurationSeconds(value) {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const source = value.normalize("NFKC").trim().toLowerCase();
  const interval = /^(\d+(?:\.\d+)?)\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*(?:秒|s|seconds?)(?:\s*\((\d+(?:\.\d+)?)\s*(?:秒|s|seconds?)\))?$/.exec(source);
  if (interval) {
    const seconds2 = Number(interval[2]) - Number(interval[1]);
    return seconds2 >= 0 && (!interval[3] || Math.abs(Number(interval[3]) - seconds2) < 1e-6) ? seconds2 : null;
  }
  const annotated = /^([^()]+)\(([^()]+)\)$/.exec(source);
  if (annotated) {
    const total = crewDurationSeconds(annotated[1]);
    const terms = annotated[2].split("+");
    const values = terms.map((term) => {
      const match = /^\s*cut[_-][\w-]+\s+(\d+(?:\.\d+)?\s*(?:秒|s|seconds?))\s*$/.exec(term);
      return match ? crewDurationSeconds(match[1]) : null;
    });
    return total !== null && terms.length > 1 && values.every((n) => n !== null) && Math.abs(values.reduce((sum, n) => sum + (n ?? 0), 0) - total) < 1e-6 ? total : null;
  }
  const scalar = /^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds|秒|秒钟)?$/.exec(source);
  if (scalar) {
    const seconds2 = Number(scalar[1]);
    return Number.isFinite(seconds2) ? seconds2 : null;
  }
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(source);
  if (!clock || Number(clock[2]) >= 60 || Number(clock[3]) >= 60) return null;
  const seconds = Number(clock[1] || 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  return Number.isFinite(seconds) ? seconds : null;
}
function normalizeCrewSeconds(value) {
  return crewDurationSeconds(value) ?? value;
}

// electron/shared/promptDuration.ts
var DEFAULT_PROMPT_TARGET_DURATION_SECONDS = 30;
function promptTargetDurationSeconds(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}
function promptVariantDurationSeconds(value) {
  if (typeof value !== "string" || !/^[1-9]\d*s$/.test(value)) return null;
  return promptTargetDurationSeconds(Number(value.slice(0, -1)));
}
function promptVariantKeys(variants) {
  if (!variants || typeof variants !== "object" || Array.isArray(variants)) return [];
  const keys = Object.keys(variants);
  if (keys.some((key2) => promptVariantDurationSeconds(key2) === null)) return [];
  return keys.sort((a, b) => Number(a.slice(0, -1)) - Number(b.slice(0, -1)));
}
function selectedPromptVariant(input) {
  const keys = promptVariantKeys(input.variants);
  if (keys.length !== 1) return null;
  const seconds = promptVariantDurationSeconds(keys[0]);
  if (input.target_duration_seconds !== void 0 && promptTargetDurationSeconds(input.target_duration_seconds) !== seconds) return null;
  return { key: keys[0], targetDurationSeconds: seconds };
}

// electron/kanban/dpFinalTiming.ts
var DP_FINAL_TIMING = "dp-final-timing/v1";
var rows2 = (value) => Array.isArray(value) ? value.map((item) => item && typeof item === "object" && !Array.isArray(item) ? item : {}) : [];
var visualShotCount = (cut) => rows2(cut?.visual_shots).length || 1;
var visualFormatMode = (count) => count === 1 ? "single_continuous_take" : "controlled_multi_shot_sequence";
var dpFinalTiming = (brief) => brief.timing_owner === DP_FINAL_TIMING;
var dpFinalTimingBody = (body) => /^\s*timing_owner:\s*dp-final-timing\/v1\s*$/m.test(body || "");
function resolveDpTiming(brief, dp, acting) {
  if (!dpFinalTiming(brief)) throw new Error("\u53EA\u63A5\u53D7\u6444\u5F71\u6700\u7EC8\u5B9A\u65F6\u7684\u5F53\u524D\u6D41\u7A0B");
  const cuts = rows2(dp.cuts);
  const plan = dp.prompt_plan;
  return {
    ...brief,
    total_duration: dp.total_duration,
    format_mode: visualFormatMode(cuts.reduce((count, cut) => count + visualShotCount(cut), 0)),
    cut_plan: brief.cut_plan.map((cut, index) => {
      const events = rows2(rows2(acting?.cuts).find((c) => c.cut_id === cut.cut_id)?.events);
      const speakers = [...new Set(events.filter((e) => e.dialogue).map((e) => String(e.speaker)))];
      return {
        ...cut,
        duration: cuts[index]?.duration,
        ...acting ? { audible_speaker: speakers[0] || "", audible_speakers: speakers } : {}
      };
    }),
    prompt_plan: { ...plan, units: rows2(plan?.units).map((unit) => ({
      ...unit,
      format_mode: visualFormatMode((Array.isArray(unit.shot_ids) ? unit.shot_ids : []).reduce(
        (count, id) => count + visualShotCount(cuts.find((cut) => cut.cut_id === id)),
        0
      ))
    })) }
  };
}
function validateUntimedDirector(brief, issues, taskId) {
  validateDirectorTemplate(brief, issues, taskId);
  const fail2 = (path2, message) => issues.push({ code: "creative_contract", path: path2, message, taskId });
  const style = (path2, message) => issues.push({ code: "creative_style", severity: "warning", path: path2, message, taskId });
  const cuts = rows2(brief.cut_plan), blocks = rows2(brief.performance_blocks);
  if (brief.target_duration_seconds !== void 0 && promptTargetDurationSeconds(brief.target_duration_seconds) === null) fail2("brief.target_duration_seconds", "\u76EE\u6807\u65F6\u957F\u987B\u4E3A\u6B63\u6574\u6570\u79D2");
  const ids = cuts.map((c) => c.cut_id);
  if (!ids.length || ids.some((id) => typeof id !== "string" || !id.trim()) || new Set(ids).size !== ids.length) fail2("brief.cut_plan", "\u5BFC\u6F14\u987B\u63D0\u4F9B\u6709\u5E8F\u3001\u552F\u4E00\u7684\u5206\u955C\u6807\u8BC6");
  if (cuts.some((c) => c.duration !== void 0 && c.duration !== null && c.duration !== "") || brief.total_duration !== void 0 && brief.total_duration !== 0 && brief.total_duration !== null && brief.total_duration !== "" || brief.prompt_plan !== void 0) style("brief", "\u5BFC\u6F14\u4EA4\u63A5\u9644\u6709\u79D2\u6570\u6216\u5206\u7EC4\uFF1B\u4FDD\u7559\u539F\u521B\u4F5C\uFF0C\u6700\u7EC8\u65F6\u957F\u4E0E\u5206\u7EC4\u4EE5\u6444\u5F71\u4EA4\u63A5\u4E3A\u51C6");
  for (const [i, cut] of cuts.entries()) {
    for (const key2 of ["dramatic_intent", "acting_focus", "physical_anchor"]) {
      if (typeof cut[key2] !== "string" || !String(cut[key2]).trim()) fail2(`brief.cut_plan[${i}].${key2}`, "\u4EA4\u63A5\u987B\u8BF4\u660E\u620F\u5267\u76EE\u7684\u3001\u8868\u6F14\u91CD\u70B9\u548C\u4EBA\u7269\u7269\u7406\u4F4D\u7F6E");
    }
  }
  for (const block of blocks) {
    if (!ids.includes(block.cut_id)) fail2("brief.performance_blocks.cut_id", "\u8868\u6F14\u91CD\u70B9\u987B\u5F15\u7528\u672C\u8F6E\u5206\u955C");
    if (block.start_seconds !== void 0 || block.end_seconds !== void 0) style("brief.performance_blocks", "\u5BFC\u6F14\u8868\u6F14\u91CD\u70B9\u9644\u6709\u65F6\u95F4\u7A97\uFF1B\u6700\u7EC8\u65F6\u95F4\u7A97\u7531\u6444\u5F71\u5B89\u6392\uFF0C\u4FDD\u7559\u539F\u6587\u4F9B\u590D\u6838");
    if (block.kind === "dialogue" && (!block.text || !block.audible_speaker)) fail2("brief.performance_blocks", "\u5BF9\u767D\u987B\u4FDD\u7559\u539F\u6587\u4E0E\u8BF4\u8BDD\u4EBA");
  }
}
function validateDpSchedule(dp, acting, issues, taskId, brief) {
  const fail2 = (path2, message) => issues.push({ code: "creative_contract", path: path2, message, taskId });
  const difference = (path2, message) => issues.push({ code: "creative_difference", severity: "warning", path: path2, message, taskId });
  const style = (path2, message) => issues.push({ code: "creative_style", severity: "warning", path: path2, message, taskId });
  const target = promptTargetDurationSeconds(brief?.target_duration_seconds) ?? DEFAULT_PROMPT_TARGET_DURATION_SECONDS;
  const cuts = rows2(dp.cuts), ids = cuts.map((c) => c.cut_id), units = rows2(dp.prompt_plan?.units);
  if (!ids.length || ids.some((id) => typeof id !== "string" || !id.trim()) || new Set(ids).size !== ids.length) fail2("result.cuts", "\u6444\u5F71\u5206\u955C\u6807\u8BC6\u987B\u975E\u7A7A\u4E14\u552F\u4E00");
  const actualDurations = cuts.map((cut) => cut.duration);
  if (actualDurations.some((value) => promptTargetDurationSeconds(value) === null) || promptTargetDurationSeconds(dp.total_duration) === null || dp.total_duration !== actualDurations.reduce((sum, value) => sum + Number(value), 0)) fail2("result.total_duration", "\u6444\u5F71\u5B9E\u9645\u6B63\u6574\u6570\u65F6\u957F\u987B\u7B49\u4E8E\u5168\u90E8\u955C\u5934\u4E4B\u548C");
  if (!units.length || JSON.stringify(units.flatMap((u) => u.shot_ids)) !== JSON.stringify(ids)) fail2("result.prompt_plan.units", "\u6444\u5F71\u6700\u7EC8\u5206\u7EC4\u987B\u6309\u987A\u5E8F\u5B8C\u6574\u8986\u76D6\u6BCF\u4E2A\u955C\u5934\u4E00\u6B21");
  for (const [i, unit] of units.entries()) {
    const group = Array.isArray(unit.shot_ids) ? unit.shot_ids : [];
    const visualCount = group.reduce((count, id) => count + visualShotCount(cuts.find((cut) => cut.cut_id === id)), 0);
    const duration = group.reduce((sum, id) => sum + Number(cuts.find((c) => c.cut_id === id)?.duration || 0), 0);
    const path2 = `result.prompt_plan.units[${i}]`;
    if (!group.length || !Number.isSafeInteger(duration) || duration <= 0) fail2(path2, "\u6444\u5F71\u6700\u7EC8\u751F\u6210\u5355\u5143\u987B\u6709\u5B8C\u6574\u955C\u5934\u548C\u6B63\u6574\u6570\u5B9E\u9645\u79D2\u6570");
    else if (duration !== target) difference(path2, `\u6700\u65B0\u5355\u5143\u5B9E\u9645 ${duration} \u79D2\uFF0C\u76EE\u6807 ${target} \u79D2\uFF1B\u4FDD\u7559\u5B8C\u6574\u5267\u60C5\u5E76\u63D0\u9192\u5DEE\u5F02`);
    if (unit.format_mode !== visualFormatMode(visualCount)) style(path2, "\u5B9E\u9645\u89C6\u89C9\u955C\u5934\u6570\u91CF\u4E0E\u6240\u6807\u5355\u5143\u5F62\u5F0F\u4E0D\u540C\uFF1B\u4FDD\u7559\u6700\u65B0\u5206\u7EC4\u5E76\u63D0\u9192\u590D\u6838");
    if (brief) validateTemplateUnit(brief, unit, issues, taskId, path2);
    else fail2(path2, "\u7F3A\u5C11\u672C\u8F6E\u5BFC\u6F14\u6A21\u677F");
    const previous = units[i - 1];
    if (previous && previous.context_id === unit.context_id) {
      const merged = [...Array.isArray(previous.shot_ids) ? previous.shot_ids : [], ...group];
      const total = merged.reduce((sum, id) => sum + Number(cuts.find((c) => c.cut_id === id)?.duration || 0), 0);
      if (total <= target && !String(unit.split_reason ?? "").trim()) style(path2, `\u540C\u8BED\u5883\u76F8\u90BB\u5355\u5143\u5408\u8BA1 ${total} \u79D2\uFF0C\u53EF\u6309 ${target} \u79D2\u76EE\u6807\u8003\u8651\u5408\u5E76\uFF1B\u4FDD\u7559\u6700\u65B0\u5206\u7EC4\u5E76\u63D0\u9192\u590D\u6838`);
    }
  }
  for (const [i, cut] of cuts.entries()) {
    const path2 = `result.cuts[${i}]`;
    const actorCut = rows2(acting?.cuts).find((c) => c.cut_id === cut.cut_id);
    if (typeof cut.editorial_reason !== "string" || !cut.editorial_reason.trim()) {
      style(path2 + ".editorial_reason", "\u6444\u5F71\u672A\u8BF4\u660E\u4FDD\u7559\u4E00\u955C\u6216\u62C6\u5206\u591A\u955C\u7684\u8282\u594F\u5224\u65AD\uFF1B\u4FDD\u7559\u4EA4\u4ED8\u5E76\u63D0\u9192\u590D\u6838");
    }
    if (cut.visual_shots !== void 0) {
      const visuals = rows2(cut.visual_shots);
      if (!Array.isArray(cut.visual_shots) || !visuals.length) fail2(path2 + ".visual_shots", "\u53EF\u9009\u89C6\u89C9\u5B50\u955C\u987B\u4E3A\u975E\u7A7A\u6570\u7EC4\uFF1B\u4FDD\u7559\u4E00\u955C\u53EF\u7701\u7565\u672C\u680F\u76EE");
      if (visuals.some((shot) => promptTargetDurationSeconds(shot.duration) === null) || visuals.reduce((sum, shot) => sum + Number(shot.duration), 0) !== cut.duration) {
        fail2(path2 + ".visual_shots.duration", "\u89C6\u89C9\u5B50\u955C\u987B\u4E3A\u6B63\u6574\u6570\u79D2\uFF0C\u5176\u65F6\u957F\u4E4B\u548C\u987B\u7B49\u4E8E\u539F\u5206\u955C\u65F6\u957F");
      }
      for (const [j, shot] of visuals.entries()) {
        const shotPath = `${path2}.visual_shots[${j}]`;
        if (shot.visual_shots !== void 0) fail2(shotPath + ".visual_shots", "\u89C6\u89C9\u5B50\u955C\u4E0D\u80FD\u518D\u5D4C\u5957\u5B50\u955C");
        validateTemplateCamera(shot, issues, taskId, shotPath);
        for (const key2 of ["performance", "continuity_in", "continuity_out"]) {
          if (typeof shot[key2] !== "string" || !String(shot[key2]).trim()) fail2(shotPath + "." + key2, "\u89C6\u89C9\u5B50\u955C\u987B\u4EA4\u4EE3\u53EF\u89C1\u8868\u6F14\u4E0E\u524D\u540E\u8FDE\u7EED\u72B6\u6001");
        }
      }
    }
    if (cut.continuous_audio_event_ids !== void 0) {
      const audioIds = cut.continuous_audio_event_ids;
      const events = rows2(actorCut?.events);
      if (!Array.isArray(audioIds) || new Set(audioIds).size !== audioIds.length || audioIds.some((id) => typeof id !== "string" || !id.trim() || !events.some((event) => event.event_id === id && ["voiceover_text", "dialogue"].some((key2) => typeof event[key2] === "string" && String(event[key2]).trim())))) {
        fail2(path2 + ".continuous_audio_event_ids", "\u8FDE\u7EED\u58F0\u97F3\u987B\u5F15\u7528\u672C\u5206\u955C\u771F\u5B9E\u4E14\u552F\u4E00\u7684\u65C1\u767D\u6216\u5BF9\u767D\u4E8B\u4EF6");
      }
      if (Array.isArray(audioIds) && audioIds.length && !rows2(cut.visual_shots).length) {
        fail2(path2 + ".continuous_audio_event_ids", "\u8FDE\u7EED\u58F0\u97F3\u5206\u79BB\u987B\u540C\u65F6\u63D0\u4F9B\u89C6\u89C9\u5B50\u955C\uFF0C\u907F\u514D\u6574\u6BB5\u8868\u6F14\u91CD\u590D\u6717\u8BFB");
      }
    }
    for (const sync of rows2(cut.performance_sync)) {
      const event = rows2(actorCut?.events).find((e) => e.event_id === sync.event_id);
      const start = sync.start_seconds, end = sync.end_seconds;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || Number(start) < 0 || Number(end) <= Number(start) || Number(end) > Number(cut.duration)) fail2(`result.cuts[${i}].performance_sync`, "\u6444\u5F71\u987B\u7ED9\u6BCF\u4E2A\u4E8B\u4EF6\u5B89\u6392\u955C\u5934\u5185\u7684\u6574\u6570\u65F6\u95F4\u7A97");
      if (event && Number(end) - Number(start) < Number(event.end_seconds) - Number(event.start_seconds)) difference(`result.cuts[${i}].performance_sync`, "\u6700\u65B0\u6444\u5F71\u65F6\u95F4\u7A97\u77ED\u4E8E\u539F\u8868\u6F14\u4F30\u65F6\uFF1B\u4FDD\u7559\u4EA4\u4ED8\u5E76\u63D0\u9192\u8868\u6F14\u4E0E\u6444\u5F71\u590D\u6838");
    }
    const keys = ["sound"];
    for (const key2 of keys) if (typeof cut[key2] !== "string" || !String(cut[key2]).trim()) fail2(`result.cuts[${i}].${key2}`, "\u987B\u4EA4\u4EE3\u672C\u955C\u6784\u56FE\u5C42\u6B21\u4E0E\u58F0\u97F3\u89E6\u53D1");
    if (brief) validateTemplateCamera(cut, issues, taskId, `result.cuts[${i}]`);
  }
}

// electron/kanban/creativeWorkflow.ts
var CREATIVE_WORKFLOW = "director-acting-dp/v1";
var rec2 = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
var list = (v) => Array.isArray(v) ? v.map(rec2) : [];
var equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
var creativeBody = (body) => /^\s*creative_workflow:\s*director-acting-dp\/v1\s*$/m.test(body || "");
var PROGRAM_ASSEMBLER = "oxlyc-program-assembly";
var programAssemblyBody = (body) => /^\s*execution_mode:\s*program_assembly\/v1\s*$/m.test(body || "");
var creativeFinalAssignee = (body) => programAssemblyBody(body) ? PROGRAM_ASSEMBLER : "film-director";
function taskResult(task) {
  try {
    return rec2(JSON.parse(task?.result || "{}"));
  } catch {
    return {};
  }
}
function creativeSchema(role, brief) {
  return role === "gaffer" ? brief?.creative_workflow === CREATIVE_WORKFLOW ? "performance-handoff/v2" : "lighting-handoff/v2" : role === "cinematographer" ? "cinematography-handoff/v2" : "production-design-canvas/v1";
}
function departmentLinked(task, rootId, tasks, creative) {
  const ids = task.parents ?? task.parent_ids ?? [];
  if (!creative || task.assignee !== "cinematographer") return ids.length === 1 && ids[0] === rootId;
  if (ids.length !== 2 || !ids.includes(rootId) || new Set(ids).size !== 2) return false;
  const actor = tasks.find((t) => t.id === ids.find((id) => id !== rootId));
  return actor?.assignee === "gaffer" && departmentLinked(actor, rootId, tasks, false);
}
function reporter(issues, taskId) {
  return (path2, message) => issues.push({ code: "creative_contract", path: path2, message, taskId });
}
function validateCreativePlan(brief, issues, taskId) {
  if (!dpFinalTiming(brief)) reporter(issues, taskId)("brief.timing_owner", "\u53EA\u63A5\u53D7\u5F53\u524D\u6444\u5F71\u6700\u7EC8\u5B9A\u65F6\u6D41\u7A0B");
  validateUntimedDirector(brief, issues, taskId);
}
function validateCreativeHandoff(result, role, brief, taskId, issues, acting) {
  const fail2 = reporter(issues, taskId);
  const difference = (path2, message) => issues.push({ code: "creative_difference", severity: "warning", path: path2, message, taskId });
  if (!dpFinalTiming(brief)) fail2("brief.timing_owner", "\u65E7\u6D41\u7A0B\u4E0D\u80FD\u8FDB\u5165\u5F53\u524D\u4EA4\u63A5");
  for (const [key2, value] of Object.entries({
    schema: creativeSchema(role, brief),
    role,
    task_id: taskId,
    root_task_id: brief.brief_id,
    brief_id: brief.brief_id,
    brief_hash: brief.brief_hash,
    task_kind: brief.task_kind,
    format_mode: brief.format_mode
  })) {
    if (result[key2] !== value) fail2(`result.${key2}`, `${key2} \u4E0E\u672C\u8F6E\u4EA4\u63A5\u8EAB\u4EFD\u4E0D\u4E00\u81F4`);
  }
  if (result.status !== "complete") fail2("result.status", "\u672C\u5C97\u6B63\u5F0F\u4EA4\u63A5\u987B\u6807\u8BB0 complete");
  if (!Array.isArray(result.director_decisions_needed)) fail2("result.director_decisions_needed", "\u5BFC\u6F14\u5F85\u88C1\u51B3\u4E8B\u9879\u987B\u4E3A\u6570\u7EC4");
  else if (result.director_decisions_needed.length) difference("result.director_decisions_needed", "\u6700\u65B0\u4EA4\u4ED8\u4ECD\u6709\u5BFC\u6F14\u5F85\u88C1\u51B3\u4E8B\u9879\uFF1B\u4FDD\u7559\u4EA4\u4ED8\u5E76\u63D0\u9192\u590D\u6838");
  if (!Array.isArray(result.continuity_locks)) fail2("result.continuity_locks", "\u987B\u63D0\u4EA4\u8FDE\u7EED\u6027\u7EA6\u675F\u6570\u7EC4");
  const cuts = list(result.cuts), seen = /* @__PURE__ */ new Set();
  {
    const durations = cuts.map((c) => c.duration);
    if (durations.some((d) => !Number.isSafeInteger(d) || Number(d) <= 0) || !Number.isSafeInteger(result.total_duration) || result.total_duration !== durations.reduce((sum, d) => sum + Number(d), 0)) fail2("result.total_duration", "\u672C\u5C97\u5B9E\u9645\u65F6\u957F\u987B\u4E3A\u6B63\u6574\u6570\uFF0C\u603B\u65F6\u957F\u987B\u7B49\u4E8E\u5168\u90E8\u5206\u955C\u4E4B\u548C\uFF1B\u4E0D\u6309\u76EE\u6807\u622A\u65AD\u5267\u60C5");
    if (role === "cinematographer") validateDpSchedule(result, acting, issues, taskId, brief);
  }
  if (!equal(cuts.map((c) => c.cut_id), brief.cut_plan.map((c) => c.cut_id))) fail2("result.cuts", "\u4EA4\u63A5\u987B\u6309\u539F\u987A\u5E8F\u8986\u76D6\u5168\u90E8\u5206\u955C");
  const text5 = (r, key2, path2) => {
    if (typeof r[key2] !== "string" || !String(r[key2]).trim()) fail2(path2 + "." + key2, "\u987B\u63D0\u4F9B\u5177\u4F53\u521B\u4F5C\u63CF\u8FF0");
  };
  cuts.forEach((c, i) => {
    const path2 = `result.cuts[${i}]`, duration = crewDurationSeconds(c.duration) || 0;
    for (const key2 of ["continuity_in", "continuity_out"]) text5(c, key2, path2);
    if (role === "gaffer") {
      validateTemplatePerformance(c, issues, taskId, path2);
      if (!Array.isArray(c.events)) fail2(path2 + ".events", "\u8868\u6F14\u4E8B\u4EF6\u987B\u4E3A\u6570\u7EC4");
      const events = list(c.events);
      if (!events.length) text5(c, "not_applicable_reason", path2);
      let previous = -1;
      for (const e of events) {
        if (typeof e.event_id !== "string" || !e.event_id || seen.has(e.event_id)) fail2(path2 + ".events", "\u4E8B\u4EF6\u6807\u8BC6\u987B\u975E\u7A7A\u4E14\u6574\u4EFD\u4EA4\u63A5\u552F\u4E00");
        seen.add(String(e.event_id));
        for (const k of ["subject", "trigger", "action", "continuity_in", "continuity_out"]) text5(e, k, path2 + ".events");
        const a = e.start_seconds, b = e.end_seconds;
        if (typeof a !== "number" || typeof b !== "number" || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || a < previous || a >= b || b > duration) fail2(path2 + ".events", "\u4E8B\u4EF6\u6309\u5F00\u59CB\u65F6\u95F4\u6392\u5217\uFF0C\u6B63\u6574\u6570\u79D2\u65F6\u95F4\u7A97\u987B\u5728\u672C\u5206\u955C\u5185");
        previous = Number(a);
        if (!["must_show", "optional", "withhold"].includes(String(e.visibility))) fail2(path2 + ".events", "\u987B\u6307\u5B9A\u4E8B\u4EF6\u53EF\u89C1\u6027");
        if (e.dialogue) for (const k of ["speaker", "dialogue", "delivery"]) text5(e, k, path2 + ".events");
      }
    } else {
      for (const k of ["framing", "angle", "focus", "movement"]) text5(rec2(c.camera), k, path2 + ".camera");
      text5(c, "lighting", path2);
      if (!Array.isArray(c.performance_sync)) fail2(path2 + ".performance_sync", "\u987B\u63D0\u4EA4\u9010\u4E8B\u4EF6\u6444\u5F71\u54CD\u5E94\u6570\u7EC4");
      const syncs = list(c.performance_sync);
      const events = list(list(acting?.cuts).find((x) => x.cut_id === c.cut_id)?.events);
      if (acting && !equal(syncs.map((s) => s.event_id).sort(), events.map((e) => e.event_id).sort())) fail2(path2, "\u6444\u5F71\u5FC5\u987B\u9010\u4E00\u8986\u76D6\u672C\u5206\u955C\u7684\u8868\u6F14\u4E8B\u4EF6");
      for (const [syncIndex, s] of syncs.entries()) {
        for (const k of ["framing_and_visibility", "focus", "movement", "trigger"]) text5(s, k, path2 + ".performance_sync");
        const event = events.find((e) => e.event_id === s.event_id);
        const coveragePath = `${path2}.performance_sync[${syncIndex}].coverage_status`;
        if (!["covered", "partial", "not_covered", "withheld"].includes(String(s.coverage_status))) {
          fail2(coveragePath, `\u4E8B\u4EF6 ${s.event_id} \u7684 coverage_status \u65E0\u6548\uFF1B\u53EA\u5141\u8BB8 covered\u3001partial\u3001not_covered\u3001withheld`);
        } else if (event?.visibility === "must_show" && s.coverage_status !== "covered") {
          difference(coveragePath, `\u4E8B\u4EF6 ${s.event_id} \u539F\u8981\u6C42 must_show\uFF0C\u6700\u65B0\u6444\u5F71\u8986\u76D6\u4E3A ${s.coverage_status}\uFF1B\u4FDD\u7559\u6700\u65B0\u4EA4\u4ED8\u5E76\u63D0\u9192\u5BFC\u6F14\u590D\u6838`);
        } else if (event?.visibility === "withhold" && s.coverage_status !== "withheld") {
          difference(coveragePath, `\u4E8B\u4EF6 ${s.event_id} \u539F\u8981\u6C42 withhold\uFF0C\u6700\u65B0\u6444\u5F71\u8986\u76D6\u4E3A ${s.coverage_status}\uFF1B\u4FDD\u7559\u6700\u65B0\u4EA4\u4ED8\u5E76\u63D0\u9192\u5BFC\u6F14\u590D\u6838`);
        }
      }
    }
  });
  if (role === "cinematographer" && acting && result.performance_source_task_id !== acting.task_id) fail2("result.performance_source_task_id", "\u6444\u5F71\u8BFB\u53D6\u7684\u8868\u6F14\u4EFB\u52A1\u4E0E\u771F\u5B9E\u4F9D\u8D56\u4E0D\u4E00\u81F4");
  if (role === "gaffer") {
    const cleanSpeaker = (s) => String(s || "").trim();
    const cleanDialogue = (s) => String(s || "").trim();
    const expected = brief.performance_blocks.filter((b) => b.kind === "dialogue").map((b) => [cleanSpeaker(b.audible_speaker), cleanDialogue(b.text)]);
    const actual = cuts.flatMap((c) => list(c.events)).filter((e) => e.dialogue).map((e) => [cleanSpeaker(e.speaker), cleanDialogue(e.dialogue)]);
    {
      const expectedCuts = brief.performance_blocks.filter((b) => b.kind === "dialogue").map((b) => b.cut_id);
      const actualCuts = cuts.flatMap((c) => list(c.events).filter((e) => e.dialogue).map(() => c.cut_id));
      if (!equal(expectedCuts, actualCuts)) difference("result.cuts.events.dialogue", "\u6700\u65B0\u53F0\u8BCD\u6240\u5C5E\u5206\u955C\u4E0E\u5BFC\u6F14\u539F\u4EA4\u63A5\u4E0D\u540C\uFF1B\u4FDD\u7559\u6700\u65B0\u4EA4\u4ED8\u5E76\u63D0\u9192\u5DEE\u5F02");
    }
    if (expected.length !== actual.length) {
      difference("result.cuts.events.dialogue", `\u5BF9\u767D\u4E8B\u4EF6\u6570\u91CF\u4E0D\u540C\uFF1A\u5BFC\u6F14 ${expected.length} \u6761\uFF0C\u6700\u65B0\u8868\u6F14 ${actual.length} \u6761\uFF1B\u4FDD\u7559\u6700\u65B0\u4EA4\u4ED8\u5E76\u63D0\u9192\u590D\u6838`);
    } else {
      expected.forEach(([speaker, dialogue], index) => {
        if (speaker !== actual[index]?.[0]) difference("result.cuts.events.dialogue", `\u7B2C ${index + 1} \u6761\u5BF9\u767D\u8BF4\u8BDD\u4EBA\u4E0E\u5BFC\u6F14\u539F\u4EA4\u63A5\u4E0D\u540C\uFF08\u539F\u4E3A\u201C${speaker}\u201D\uFF09\uFF1B\u4FDD\u7559\u6700\u65B0\u4EA4\u4ED8\u5E76\u63D0\u9192\u590D\u6838`);
        if (dialogue !== actual[index]?.[1]) difference("result.cuts.events.dialogue", `\u7B2C ${index + 1} \u6761\u5BF9\u767D\u4E0E\u5BFC\u6F14\u539F\u6587\u4E0D\u540C\uFF1B\u4FDD\u7559\u6700\u65B0\u53F0\u8BCD\u5E76\u63D0\u9192\u5DEE\u5F02`);
      });
    }
  }
}

// electron/i18n.ts
var translations = {
  "zh-CN": {
    "workspace.selectTitle": "\u9009\u62E9 Dopi \u9879\u76EE\u6587\u4EF6\u5939",
    "workspace.exportPackage": "\u4FDD\u5B58\u9879\u76EE\u538B\u7F29\u5305",
    "workspace.openPackage": "\u6253\u5F00\u9879\u76EE\u538B\u7F29\u5305",
    "workspace.packageFilter": "DOPI \u9879\u76EE\u538B\u7F29\u5305",
    "workspace.invalidPackage": "\u672A\u627E\u5230\u6709\u6548\u7684 DOPI \u9879\u76EE\u6E05\u5355\u3002\u8BF7\u9009\u62E9\u5B8C\u6574\u7684\u9879\u76EE\u538B\u7F29\u5305\u6216\u9879\u76EE\u6587\u4EF6\u5939\u3002",
    "workspace.projectUnavailable": "\u627E\u4E0D\u5230\u9879\u76EE\u6587\u4EF6\u5939\uFF0C\u8BF7\u68C0\u67E5\u9879\u76EE\u4F4D\u7F6E\u3002",
    "workspace.duplicateTitle": "\u9879\u76EE\u5E93\u4E2D\u5DF2\u6709\u6B64\u9879\u76EE\uFF0C\u8981\u6253\u5F00\u672C\u5730\u7248\u672C\u5417\uFF1F",
    "workspace.duplicateDetail": "\u672C\u5730\u9879\u76EE\u4F4D\u4E8E {{path}}\u3002\u6253\u5F00\u672C\u5730\u7248\u672C\u4F1A\u4F7F\u7528\u8FD9\u4E2A\u6587\u4EF6\u5939\u4E2D\u7684\u5185\u5BB9\u3002\u8981\u6253\u5F00\u6536\u5230\u7684\u7248\u672C\uFF0C\u8BF7\u5148\u4ECE\u9879\u76EE\u5E93\u79FB\u9664\u672C\u5730\u9879\u76EE\uFF0C\u518D\u91CD\u65B0\u6253\u5F00\u6536\u5230\u7684\u6587\u4EF6\u3002",
    "workspace.openExisting": "\u6253\u5F00\u672C\u5730\u7248\u672C",
    "workspace.openButton": "\u6253\u5F00\u6587\u4EF6\u5939",
    "workspace.invalidFolder": "\u672A\u9009\u62E9\u6709\u6548\u7684\u6587\u4EF6\u5939",
    "workspace.protectedFolder": "\u201C{{path}}\u201D \u662F\u4E3B\u76EE\u5F55\u6216\u7CFB\u7EDF\u5173\u952E\u76EE\u5F55\uFF0C\u4E0D\u80FD\u4F5C\u4E3A Dopi \u9879\u76EE\u6587\u4EF6\u5939\uFF08\u4F1A\u6C61\u67D3\u4F60\u7684\u7167\u7247/\u97F3\u4E50/\u7CFB\u7EDF\u6587\u4EF6\uFF09\u3002\u8BF7\u65B0\u5EFA\u6216\u53E6\u9009\u4E00\u4E2A\u7A7A\u6587\u4EF6\u5939\u3002",
    "workspace.initializeTitle": "\u521D\u59CB\u5316 Dopi \u9879\u76EE\u6587\u4EF6\u5939\uFF1F",
    "workspace.initializeDetail": "Dopi \u4F1A\u5728\u6B64\u6587\u4EF6\u5939\u521B\u5EFA .oxlyc/\uFF0C\u5E76\u628A\u751F\u6210\u7684\u56FE\u7247\u3001\u89C6\u9891\u4FDD\u5B58\u5230 assets/ \u548C exports/.\n\n{{path}}",
    "common.cancel": "\u53D6\u6D88",
    "common.initialize": "\u521D\u59CB\u5316",
    "common.unknownError": "\u672A\u77E5\u9519\u8BEF",
    "dreamina.reusedLogin": "\u5373\u68A6\u5DF2\u590D\u7528\u672C\u673A\u767B\u5F55\u6001\uFF0C\u65E0\u9700\u91CD\u65B0\u626B\u7801\u3002Dopi \u4F1A\u5237\u65B0\u5F53\u524D\u767B\u5F55\u72B6\u6001\u3002",
    "dreamina.loginStartFailed": "\u53D1\u8D77\u5373\u68A6\u767B\u5F55\u5931\u8D25\uFF1A{{message}}",
    "dreamina.missingDeviceCode": "\u7F3A\u5C11 device_code",
    "dreamina.loginSuccess": "\u767B\u5F55\u6210\u529F",
    "dreamina.waiting": "\u7B49\u5F85\u6388\u6743\u4E2D\u2026",
    "dreamina.loginFailed": "\u767B\u5F55\u5931\u8D25",
    "dreamina.installed": "\u5373\u68A6 CLI \u5DF2\u5B89\u88C5",
    "dreamina.windowsArch": "\u5373\u68A6\u5B98\u65B9\u76EE\u524D\u63D0\u4F9B Windows x64 \u7EC4\u4EF6\u3002\u5F53\u524D\u67B6\u6784\u4E3A {{arch}}\u3002",
    "dreamina.invalidDownload": "\u5373\u68A6\u5B98\u65B9\u7EC4\u4EF6\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u5B89\u88C5\u3002",
    "dreamina.installTimeout": "\u5B89\u88C5\u8D85\u65F6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u6216\u7EC8\u7AEF\u624B\u52A8\u5B89\u88C5\u3002",
    "dreamina.installFailed": "\u5B89\u88C5\u5931\u8D25\uFF1A{{message}}",
    "dreamina.installComplete": "\u5373\u68A6 CLI \u5B89\u88C5\u5B8C\u6210\u3002",
    "dreamina.installIncomplete": "\u5B89\u88C5\u672A\u5B8C\u6210\uFF1A{{message}}",
    "libtv.notInstalled": "\u672A\u627E\u5230 LibTV \u672C\u673A\u7EC4\u4EF6\uFF08libtv\uFF09\u3002",
    "libtv.updateRequired": "LibTV {{version}} \u7248\u672C\u8FC7\u65E7\uFF0C\u8BF7\u5148\u66F4\u65B0\u5230 {{required}}\u3002",
    "libtv.loginSuccess": "LibTV \u767B\u5F55\u6210\u529F",
    "libtv.mcpConfirmMessage": "\u5141\u8BB8 Agent \u6267\u884C LibTV \u5DE5\u5177\u300C{{tool}}\u300D\uFF1F",
    "libtv.mcpConfirmDetail": "\u8FD9\u9879\u64CD\u4F5C\u53EF\u80FD\u4FEE\u6539 LibTV \u8FDC\u7A0B\u9879\u76EE\uFF0C\u751F\u6210\u4EFB\u52A1\u53EF\u80FD\u6D88\u8017\u4F60\u7684\u8D26\u6237\u989D\u5EA6\u3002\u4EE5\u4E0B\u662F\u672C\u6B21\u8BF7\u6C42\u53C2\u6570\uFF1A",
    "libtv.mcpConfirmRun": "\u5141\u8BB8\u672C\u6B21\u64CD\u4F5C",
    "libtv.loginTimeout": "LibTV \u767B\u5F55\u8D85\u65F6\uFF0C\u8BF7\u5728\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743\u540E\u91CD\u8BD5\u3002",
    "libtv.installExtractFailed": "LibTV Skill \u89E3\u538B\u5931\u8D25\uFF1A{{message}}",
    "libtv.installPackageIncomplete": "\u5B98\u65B9 LibTV Skill \u5305\u4E0D\u5B8C\u6574\uFF0C\u7F3A\u5C11\u8BF4\u660E\u6216\u5F53\u524D\u5E73\u53F0\u5B89\u88C5\u811A\u672C\u3002",
    "libtv.installDocsInvalid": "\u5B98\u65B9 LibTV Skill \u7684\u767B\u5F55/\u5B89\u88C5\u8BF4\u660E\u6821\u9A8C\u5931\u8D25\u3002",
    "libtv.installFailed": "LibTV \u5B89\u88C5\u5931\u8D25\uFF1A{{message}}",
    "libtv.installVerifyFailed": "LibTV \u5DF2\u6267\u884C\u5B89\u88C5\u4F46\u9A8C\u8BC1\u5931\u8D25\uFF1A{{message}}",
    "libtv.installComplete": "LibTV {{version}} \u5B89\u88C5\u5B8C\u6210",
    "tasks.trackingLost": "\u672C\u5730\u4EFB\u52A1\u8FFD\u8E2A\u5DF2\u4E22\u5931\uFF08\u53EF\u80FD\u56E0\u5E76\u53D1\u8FC7\u9AD8\u88AB\u6E05\u7406\uFF09\u3002\u8BE5\u4EFB\u52A1\u53EF\u80FD\u5DF2\u5728\u4F9B\u5E94\u5546\u4FA7\u5B8C\u6210\u2014\u2014\u8BF7\u7A0D\u540E\u91CD\u8BD5\u6216\u5728\u4F9B\u5E94\u5546\u540E\u53F0\u67E5\u770B\u3002",
    "tasks.unknown": "\u672A\u77E5\u4EFB\u52A1\uFF1A\u8BE5\u4EFB\u52A1\u4E0D\u5728\u672C\u5730\u5F85\u529E\u7F13\u5B58\u4E2D\uFF08\u53EF\u80FD\u4ECE\u672A\u53D7\u7406\u6216 id \u6709\u8BEF\uFF09\u3002",
    "updater.devUnavailable": "\u5F00\u53D1\u6A21\u5F0F\u4E0B\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5728\u5B89\u88C5\u7248\u4E2D\u68C0\u67E5\u66F4\u65B0",
    "updater.releaseUnavailable": "\u6682\u672A\u627E\u5230\u9002\u7528\u4E8E\u6B64\u7CFB\u7EDF\u7684\u66F4\u65B0\u5305\u3002\u5B89\u88C5\u5305\u53EF\u80FD\u5C1A\u672A\u53D1\u5E03\uFF0C\u6216\u53D1\u5E03\u9875\u6682\u65F6\u65E0\u6CD5\u8BBF\u95EE\u3002",
    "updater.accessDenied": "\u66F4\u65B0\u670D\u52A1\u5668\u62D2\u7EDD\u8BBF\u95EE\uFF0C\u8BF7\u786E\u8BA4 CNB \u5B89\u88C5\u5305\u5DF2\u5F00\u653E\u4E0B\u8F7D\u3002",
    "agent.confirmTimeout": "\u5DE5\u5177\u786E\u8BA4\u8D85\u65F6\uFF08\u957F\u65F6\u95F4\u65E0\u54CD\u5E94\uFF0C\u5DF2\u81EA\u52A8\u8DF3\u8FC7\uFF09",
    "agent.sessionCancelled": "\u4F1A\u8BDD\u5DF2\u53D6\u6D88",
    "agent.hermesRetry": "Hermes \u8FDE\u63A5\u4E2D\u65AD\uFF0CDopi \u6B63\u5728\u91CD\u8BD5",
    "agent.waitingOxlycConfirmation": "\u7B49\u5F85 Dopi \u786E\u8BA4",
    "agent.hermesReasoning": "Hermes \u6B63\u5728\u601D\u8003",
    "agent.hermesTool": "Hermes \u5DE5\u5177",
    "agent.apiNotConfigured": "\u6240\u9009\u6587\u672C API \u4E0D\u53EF\u7528\uFF1A\u8BF7\u68C0\u67E5\u201CAI \u4E0E\u6A21\u578B\u201D\u7684\u901A\u7528\u9ED8\u8BA4\u9879\uFF0C\u6216\u89D2\u8272\u8BBE\u7F6E\u4E2D\u9009\u62E9\u7684\u5DF2\u63A5\u5165\uFF0F\u81EA\u5B9A\u4E49 API\uFF08\u6A21\u578B\u3001\u5E73\u53F0\u5F00\u5173\u3001\u5730\u5740\u548C\u5BC6\u94A5\uFF09\u3002\u7CFB\u7EDF\u672A\u81EA\u52A8\u5207\u6362\u5230\u5176\u4ED6 API\u3002",
    "scriptImport.title": "\u5BFC\u5165\u5267\u672C",
    "scriptImport.documentFilter": "\u5267\u672C\u6587\u6863",
    "scriptImport.allFilesFilter": "\u6240\u6709\u6587\u4EF6",
    "scriptImport.readFailed": "\u65E0\u6CD5\u8BFB\u53D6\u5267\u672C\uFF0C\u8BF7\u68C0\u67E5\u6587\u4EF6\u662F\u5426\u5B8C\u6574\u5E76\u5305\u542B\u53EF\u63D0\u53D6\u7684\u6B63\u6587\u3002",
    "crewContract.finalTaskMissing": "\u627E\u4E0D\u5230\u6700\u7EC8\u4EFB\u52A1",
    "promptExport.finalTitle": "\u6700\u7EC8\u63D0\u793A\u8BCD",
    "promptExport.validationUnavailable": "\u5267\u7EC4\u4EA4\u4ED8\u6821\u9A8C\u65E0\u6CD5\u8FD0\u884C\uFF1A{{message}}",
    "promptExport.invalidFinalResult": "\u6700\u7EC8\u7ED3\u679C\u7F3A\u5C11\u53EF\u5BFC\u51FA\u7684\u63D0\u793A\u8BCD\u6B63\u6587\u6216\u6587\u4EF6\u683C\u5F0F\u5B57\u6BB5\uFF1B\u5B8C\u6210\u6458\u8981\u4E0D\u80FD\u66FF\u4EE3\u6B63\u6587",
    "promptExport.missingProjectId": "\u65E0\u6CD5\u4ECE\u4EFB\u52A1\u4F1A\u8BDD\u6807\u8BC6\u4E2D\u89E3\u6790\u9879\u76EE ID",
    "promptExport.projectResolveFailed": "\u9879\u76EE\u8DEF\u5F84\u89E3\u6790\u5931\u8D25\uFF1A{{message}}",
    "promptExport.projectRootUnavailable": "\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u53EF\u7528\uFF1A{{projectId}}",
    "promptExport.shaVerificationFailed": "\u5199\u5165 {{destination}} \u526F\u672C\u540E SHA-256 \u6821\u9A8C\u5931\u8D25",
    "export.fullVideoTitle": "\u5BFC\u51FA\u5B8C\u6574\u89C6\u9891",
    "export.mp4Filter": "MP4 \u89C6\u9891",
    "browser.promptCategory.image": "\u56FE\u7247\u63D0\u793A\u8BCD",
    "browser.promptCategory.video": "\u89C6\u9891\u63D0\u793A\u8BCD",
    "bot.defaultTitle": "\u72EC\u7ACB\u521B\u4F5C BOT",
    "bot.defaultDescription": "\u72EC\u7ACB\u5B8C\u6210\u5F53\u524D\u9879\u76EE\u5DE5\u4F5C\uFF0C\u4E0D\u53C2\u4E0E\u5267\u7EC4\u534F\u4F5C\u3002"
  },
  en: {
    "workspace.selectTitle": "Choose an Dopi project folder",
    "workspace.exportPackage": "Save project archive",
    "workspace.openPackage": "Open project archive",
    "workspace.packageFilter": "DOPI project archive",
    "workspace.invalidPackage": "No valid DOPI project manifest was found. Choose a complete project archive or project folder.",
    "workspace.projectUnavailable": "Could not find the project folder. Check the project location.",
    "workspace.duplicateTitle": "This project is already in your library. Open the local version?",
    "workspace.duplicateDetail": "The local version uses the files in {{path}}. To open the incoming version, first remove the local project from your library, then open the incoming file again.",
    "workspace.openExisting": "Open local version",
    "workspace.openButton": "Open folder",
    "workspace.invalidFolder": "No valid folder was selected",
    "workspace.protectedFolder": "\u201C{{path}}\u201D is your home folder or a protected system folder and cannot be used as an Dopi project folder. Choose or create an empty folder instead.",
    "workspace.initializeTitle": "Initialize this Dopi project folder?",
    "workspace.initializeDetail": "Dopi will create .oxlyc/ here and save generated images and videos in assets/ and exports/.\n\n{{path}}",
    "common.cancel": "Cancel",
    "common.initialize": "Initialize",
    "common.unknownError": "Unknown error",
    "dreamina.reusedLogin": "Dreamina reused the existing local sign-in. No new QR scan is needed; Dopi will refresh the current status.",
    "dreamina.loginStartFailed": "Could not start Dreamina sign-in: {{message}}",
    "dreamina.missingDeviceCode": "Missing device_code",
    "dreamina.loginSuccess": "Signed in",
    "dreamina.waiting": "Waiting for authorization\u2026",
    "dreamina.loginFailed": "Sign-in failed",
    "dreamina.installed": "Dreamina CLI is installed",
    "dreamina.windowsArch": "The official Dreamina component is available for Windows x64. Current architecture: {{arch}}.",
    "dreamina.invalidDownload": "The official Dreamina component could not be verified. Please retry installation.",
    "dreamina.installTimeout": "Installation timed out. Try again later or install it manually in a terminal.",
    "dreamina.installFailed": "Installation failed: {{message}}",
    "dreamina.installComplete": "Dreamina CLI installation completed.",
    "dreamina.installIncomplete": "Installation did not complete: {{message}}",
    "libtv.notInstalled": "LibTV local component (libtv) not found.",
    "libtv.updateRequired": "LibTV {{version}} is outdated. Update to {{required}} first.",
    "libtv.loginSuccess": "Signed in to LibTV",
    "libtv.mcpConfirmMessage": "Allow the Agent to run LibTV tool \u201C{{tool}}\u201D?",
    "libtv.mcpConfirmDetail": "This operation may change your remote LibTV project. Generation can use your account credits. Request parameters:",
    "libtv.mcpConfirmRun": "Allow this operation",
    "libtv.loginTimeout": "LibTV sign-in timed out. Finish authorizing in the browser and try again.",
    "libtv.installExtractFailed": "Could not extract the LibTV Skill: {{message}}",
    "libtv.installPackageIncomplete": "The official LibTV Skill is missing its instructions or platform installer.",
    "libtv.installDocsInvalid": "The official LibTV Skill installation or sign-in instructions could not be validated.",
    "libtv.installFailed": "LibTV installation failed: {{message}}",
    "libtv.installVerifyFailed": "LibTV installation ran but verification failed: {{message}}",
    "libtv.installComplete": "LibTV {{version}} installed",
    "tasks.trackingLost": "Local task tracking was lost, possibly because too many tasks were running. The provider may still have completed it; try again later or check the provider dashboard.",
    "tasks.unknown": "Unknown task: it is not in the local pending-task cache. It may never have been accepted, or its ID may be incorrect.",
    "updater.devUnavailable": "Updates are unavailable in development mode. Check for updates in an installed build.",
    "updater.releaseUnavailable": "No update package is available for this system. It may not have been published yet, or the release page may be inaccessible.",
    "updater.accessDenied": "The update server denied access. Check that the CNB release assets are available for download.",
    "agent.confirmTimeout": "Tool confirmation timed out and the action was skipped",
    "agent.sessionCancelled": "The session was cancelled",
    "agent.hermesRetry": "Hermes disconnected. Dopi is retrying",
    "agent.waitingOxlycConfirmation": "Waiting for Dopi confirmation",
    "agent.hermesReasoning": "Hermes is reasoning",
    "agent.hermesTool": "Hermes tool",
    "agent.apiNotConfigured": "The selected text API is unavailable. Check the general default in AI & models or this role's connected/custom API (model, provider status, URL and key). No automatic API switch occurred.",
    "scriptImport.title": "Import script",
    "scriptImport.documentFilter": "Script documents",
    "scriptImport.allFilesFilter": "All files",
    "scriptImport.readFailed": "Could not read the script. Check that the file is complete and contains readable text.",
    "crewContract.finalTaskMissing": "The final task could not be found",
    "promptExport.finalTitle": "Final prompt",
    "promptExport.validationUnavailable": "Crew delivery validation could not run: {{message}}",
    "promptExport.invalidFinalResult": "The final result is missing prompt text or required file-format fields; a completion summary cannot replace the prompts",
    "promptExport.missingProjectId": "The project ID could not be parsed from the task session identifier",
    "promptExport.projectResolveFailed": "Project path resolution failed: {{message}}",
    "promptExport.projectRootUnavailable": "Project root is unavailable: {{projectId}}",
    "promptExport.shaVerificationFailed": "SHA-256 verification failed after writing the {{destination}} copy",
    "export.fullVideoTitle": "Export full video",
    "export.mp4Filter": "MP4 video",
    "browser.promptCategory.image": "Image prompts",
    "browser.promptCategory.video": "Video prompts",
    "bot.defaultTitle": "Standalone creative BOT",
    "bot.defaultDescription": "Works independently in the current project without crew collaboration."
  }
};
var currentLocale = "zh-CN";
function desktopT(key2, values = {}) {
  let text5 = translations[currentLocale][key2];
  for (const [name, value] of Object.entries(values)) {
    text5 = text5.replaceAll(`{{${name}}}`, String(value));
  }
  return text5;
}

// electron/kanban/crewDeliveryPolicy.ts
var DELIVERY_FIRST = "delivery-first/v1";
function hasDeliveryFirstPolicy(body) {
  return typeof body === "string" && /^delivery_policy:\s*delivery-first\/v1\s*$/m.test(body);
}
var ADVISORY = /* @__PURE__ */ new Set([
  "creative_difference",
  "creative_style",
  "duration_target_difference",
  "asset_reference_manifest",
  "asset_reference_assets",
  "asset_reference_shot_coverage",
  "video_unit_references_missing",
  "video_unit_reference_unknown",
  "video_unit_reference_inactive",
  "video_unit_asset_reference_missing",
  "video_unit_reference_outside_active",
  "video_unit_reference_duplicate",
  "video_unit_reference_line_format",
  "video_unit_reference_description",
  "video_unit_voice_reference_missing",
  "video_unit_voice_reference_format",
  "video_unit_scene_reference_missing",
  "video_unit_context_leak",
  "video_unit_section_timing_not_local",
  "video_prompt_context_required",
  "video_section_unspecified",
  "video_generation_plan_required",
  "unresolved_director_decision",
  "department_revision_required",
  "handoff_status_decisions",
  "handoff_decision_required",
  "handoff_professional_field",
  "handoff_professional_language",
  "handoff_camera_emotion_source"
]);
function deliveryIssues(issues, enabled) {
  if (enabled) for (const issue2 of issues) {
    if (ADVISORY.has(issue2.code) || issue2.severity === "warning") {
      issue2.severity = "warning";
      issue2.autoRework = false;
    }
  }
  return issues.filter((issue2) => issue2.severity !== "warning");
}
function asDeliveryWarnings(issues) {
  return issues.map((issue2) => ({ ...issue2, severity: "warning", autoRework: false }));
}

// electron/kanban/actorBlocking.ts
var record = (v) => !!v && typeof v === "object" && !Array.isArray(v);
var nonempty = (v) => typeof v === "string" && !!v.trim();
function orderBlockingChanges(value, cuts) {
  if (!record(value) || !Array.isArray(value.changes)) return value;
  const order = new Map(cuts.map((cut, index) => [cut.cut_id, index]));
  const changes = value.changes;
  if (changes.some((change) => !record(change) || !nonempty(change.cut_id) || !order.has(change.cut_id)) || new Set(changes.map((change) => change.cut_id)).size !== changes.length) return value;
  return { ...value, changes: [...changes].sort((left, right) => order.get(left.cut_id) - order.get(right.cut_id)) };
}
function parseActorBlocking(value, cuts, issues, taskId) {
  const reject = (message, path2 = "brief.blocking_plan") => {
    issues.push({ code: "actor_blocking", path: path2, message, taskId, autoRework: false });
    return null;
  };
  if (!record(value) || value.schema !== "actor-blocking/v1" || !Array.isArray(value.scenes) || !value.scenes.length || !Array.isArray(value.changes)) return reject('\u7AD9\u4F4D\u8BA1\u5212\u987B\u542B schema="actor-blocking/v1"\u3001\u975E\u7A7A scenes \u6570\u7EC4\u548C changes \u6570\u7EC4\uFF1B\u6BCF\u573A\u586B\u5199 scene_id\u3001geography\u3001actors\uFF0C\u9759\u6B62\u65F6 changes=[]\u3002\u4E0D\u8981\u65B0\u589E\u65C1\u767D\u7AD9\u4F4D\u3002');
  const scenes = /* @__PURE__ */ new Map();
  for (const [sceneIndex, scene] of value.scenes.entries()) {
    const scenePath = `brief.blocking_plan.scenes[${sceneIndex}]`;
    if (!record(scene) || !nonempty(scene.scene_id) || scenes.has(scene.scene_id) || !nonempty(scene.geography) || !Array.isArray(scene.actors)) return reject("\u573A\u666F\u987B\u6709\u552F\u4E00 scene_id\u3001\u56FA\u5B9A\u5730\u6807 geography \u548C actors \u6570\u7EC4", scenePath);
    const actors = /* @__PURE__ */ new Set();
    for (const [actorIndex, actor] of scene.actors.entries()) {
      const actorPath = `${scenePath}.actors[${actorIndex}]`;
      if (!record(actor)) return reject("\u7AD9\u4F4D\u4EBA\u7269\u5FC5\u987B\u662F\u5BF9\u8C61", actorPath);
      const missing = ["actor", "position", "facing", "gaze"].filter((key2) => !nonempty(actor[key2]));
      if (missing.length) return reject(`\u7AD9\u4F4D\u4EBA\u7269\u7F3A\u5C11\u975E\u7A7A\u5B57\u6BB5\uFF1A${missing.join("\u3001")}`, actorPath);
      if (actors.has(String(actor.actor))) return reject(`\u573A\u666F ${scene.scene_id} \u4E2D ${actor.actor} \u91CD\u590D\uFF1B\u6BCF\u4E2A\u5B9E\u9645\u4EBA\u7269\u6216\u7FA4\u4F53\u53EA\u4FDD\u7559\u4E00\u6761\u7AD9\u4F4D`, `${actorPath}.actor`);
      actors.add(String(actor.actor));
    }
    scenes.set(scene.scene_id, actors);
  }
  let sceneId = String(value.scenes[0].scene_id);
  let previousIndex = -1;
  for (const [changeIndex, change] of value.changes.entries()) {
    const changePath = `brief.blocking_plan.changes[${changeIndex}]`;
    if (!record(change)) return reject("changes \u53EA\u80FD\u5305\u542B\u660E\u786E\u7684\u6362\u573A\u6216\u4EBA\u7269\u8FD0\u52A8", changePath);
    const index = cuts.findIndex((cut) => cut.cut_id === change.cut_id);
    if (index < 0) return reject(`\u7AD9\u4F4D\u53D8\u5316\u5F15\u7528\u4E86 cut_plan \u4E2D\u4E0D\u5B58\u5728\u7684 ${String(change.cut_id)}\uFF1B\u8BF7\u6539\u7528\u771F\u5B9E CUT id \u6216\u5220\u53BB\u8FC7\u671F\u53D8\u5316`, `${changePath}.cut_id`);
    if (index <= previousIndex) return reject(`\u7AD9\u4F4D\u53D8\u5316 ${String(change.cut_id)} \u5FC5\u987B\u6309\u771F\u5B9E CUT \u987A\u5E8F\u6392\u5217\uFF0C\u6BCF\u4E2A CUT \u81F3\u591A\u4E00\u6761`, `${changePath}.cut_id`);
    previousIndex = index;
    if (change.scene_id !== void 0) {
      if (!nonempty(change.scene_id) || !scenes.has(change.scene_id)) return reject("\u6362\u573A\u5FC5\u987B\u6307\u5411\u5DF2\u6709\u573A\u666F\uFF0C\u4E0D\u80FD\u7528\u6362\u673A\u4F4D\u4EE3\u66FF\u4EBA\u7269\u79FB\u52A8");
      sceneId = change.scene_id;
    }
    if (change.moves !== void 0 && !Array.isArray(change.moves)) return reject("moves \u5FC5\u987B\u662F\u6570\u7EC4");
    for (const [moveIndex, move] of (change.moves ?? []).entries()) {
      const movePath = `${changePath}.moves[${moveIndex}]`;
      if (!record(move) || !nonempty(move.actor) || !scenes.get(sceneId)?.has(move.actor)) {
        return reject(`${String(change.cut_id)} \u7684\u4EBA\u7269 ${record(move) ? String(move.actor) : "(\u65E0\u6548\u9879)"} \u4E0D\u5728\u573A\u666F ${sceneId} \u7684 actors \u4E2D\uFF1B\u53EA\u4E3A\u5B9E\u9645\u5728\u573A\u4EBA\u7269\u5199\u7AD9\u4F4D`, `${movePath}.actor`);
      }
      if (!nonempty(move.action)) return reject(`${String(change.cut_id)} \u7684 ${move.actor} \u7F3A\u5C11\u53EF\u89C2\u5BDF\u7684 action`, `${movePath}.action`);
      if (!["position", "facing", "gaze"].some((key2) => nonempty(move[key2]))) {
        return reject(`${String(change.cut_id)} \u7684 ${move.actor} \u81F3\u5C11\u987B\u6539\u53D8 position\u3001facing \u6216 gaze \u4E00\u9879\uFF1B\u9759\u6B62\u65E0\u9700\u5199 move`, movePath);
      }
      if (["position", "facing", "gaze"].some((key2) => move[key2] !== void 0 && !nonempty(move[key2]))) {
        return reject(`${String(change.cut_id)} \u7684 ${move.actor} \u4E0D\u5F97\u628A position\u3001facing \u6216 gaze \u5199\u6210\u7A7A\u503C\uFF1B\u7701\u7565\u7684\u72B6\u6001\u81EA\u52A8\u7EE7\u627F`, movePath);
      }
    }
  }
  const plan = value;
  return {
    schema: "actor-blocking/v1",
    scenes: plan.scenes.map((scene) => ({
      scene_id: scene.scene_id,
      geography: scene.geography,
      actors: scene.actors.map((actor) => ({ actor: actor.actor, position: actor.position, facing: actor.facing, gaze: actor.gaze }))
    })),
    changes: plan.changes.map((change) => ({
      cut_id: change.cut_id,
      ...change.scene_id ? { scene_id: change.scene_id } : {},
      ...change.moves ? { moves: change.moves.map((move) => ({
        actor: move.actor,
        action: move.action,
        ...move.position !== void 0 ? { position: move.position } : {},
        ...move.facing !== void 0 ? { facing: move.facing } : {},
        ...move.gaze !== void 0 ? { gaze: move.gaze } : {}
      })) } : {}
    }))
  };
}

// electron/kanban/blockingParticipants.ts
var NARRATION = /^(旁白|画外旁白|画外音|解说|解说员|narrator|narration|voice[ -]?over|v\.?o\.?)(?:\s*[（(](?:o\.?v\.?|v\.?o\.?|画外音)[）)])?$/i;
var isNarrationVoice = (name) => NARRATION.test(name.trim());
function blockingParticipants(brief, issues, taskId) {
  const declared = brief.audio_only_speakers ?? [];
  if (!Array.isArray(declared) || declared.some((name) => typeof name !== "string" || !name.trim())) {
    issues.push({
      code: "actor_blocking",
      path: "brief.audio_only_speakers",
      taskId,
      message: sourceText("audioOnlySourcesMustBeAnArrayOf")
    });
  }
  const audioOnly = new Set(Array.isArray(declared) ? declared.filter((name) => typeof name === "string").map((name) => name.trim()) : []);
  const physical = /* @__PURE__ */ new Set([
    ...brief.performance_blocks.filter((block) => block.kind !== "dialogue").flatMap((block) => block.participants),
    ...brief.coverage_plan.flatMap((coverage) => coverage.visual_subjects)
  ]);
  for (const name of audioOnly) if (physical.has(name)) {
    issues.push({
      code: "actor_blocking",
      path: "brief.audio_only_speakers",
      taskId,
      message: sourceText("isListedAsBothAudioOnlyAndPhysically", { value1: name })
    });
  }
  const candidates = new Set([
    ...brief.performance_blocks.flatMap((block) => block.participants),
    ...brief.acting_direction?.characters.map((actor) => actor.name) ?? [],
    ...brief.cut_plan.map((cut) => cut.audible_speaker || "")
  ].filter(Boolean));
  return [...candidates].filter((name) => physical.has(name) || !audioOnly.has(name) && !isNarrationVoice(name));
}

// electron/kanban/legacyStoredObject.ts
function parseLegacyStoredObject(source) {
  if (source.length > 8e6 || !source.trimStart().startsWith("{")) return null;
  let pos = 0;
  let nodes = 0;
  const fail2 = () => {
    throw new Error("Invalid stored literal");
  };
  const space = () => {
    while (/\s/.test(source[pos] ?? "") && pos < source.length) pos++;
  };
  const string = () => {
    const quote = source[pos++];
    let value = "";
    while (pos < source.length) {
      const char = source[pos++];
      if (char === quote) return value;
      if (char === "\n" || char === "\r" || char.charCodeAt(0) < 32) fail2();
      if (char !== "\\") {
        value += char;
        continue;
      }
      const escaped = source[pos++];
      const simple = { "\\": "\\", "'": "'", '"': '"', n: "\n", r: "\r", t: "	", b: "\b", f: "\f", a: "\x07", v: "\v" };
      if (Object.hasOwn(simple, escaped)) {
        value += simple[escaped];
        continue;
      }
      const width = escaped === "x" ? 2 : escaped === "u" ? 4 : escaped === "U" ? 8 : 0;
      if (!width) fail2();
      const hex = source.slice(pos, pos + width);
      if (hex.length !== width || !/^[0-9a-f]+$/i.test(hex)) fail2();
      const code = Number.parseInt(hex, 16);
      if (code > 1114111) fail2();
      value += String.fromCodePoint(code);
      pos += width;
    }
    return fail2();
  };
  const read = (depth) => {
    if (depth > 64 || ++nodes > 2e5) fail2();
    space();
    const char = source[pos];
    if (char === '"' || char === "'") return string();
    if (char === "{" || char === "[") {
      pos++;
      const object2 = char === "{";
      const end = object2 ? "}" : "]";
      const entries = /* @__PURE__ */ Object.create(null);
      const list2 = [];
      space();
      if (source[pos] === end) {
        pos++;
        return object2 ? entries : list2;
      }
      while (pos < source.length) {
        if (object2) {
          space();
          if (source[pos] !== '"' && source[pos] !== "'") fail2();
          const key2 = string();
          if (Object.hasOwn(entries, key2)) fail2();
          space();
          if (source[pos++] !== ":") fail2();
          entries[key2] = read(depth + 1);
        } else list2.push(read(depth + 1));
        space();
        if (source[pos] === end) {
          pos++;
          return object2 ? entries : list2;
        }
        if (source[pos++] !== ",") fail2();
        space();
        if (source[pos] === end) {
          pos++;
          return object2 ? entries : list2;
        }
      }
      return fail2();
    }
    for (const [token, value2] of [["True", true], ["False", false], ["None", null]]) {
      if (source.startsWith(token, pos)) {
        pos += token.length;
        return value2;
      }
    }
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(pos));
    if (!number) return fail2();
    const value = Number(number[0]);
    if (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)) fail2();
    pos += number[0].length;
    return value;
  };
  try {
    const value = read(0);
    space();
    return pos === source.length && value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// electron/kanban/crewDeliveryNormalization.ts
var object = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
function normalizeCrewDelivery(value) {
  let result = structuredClone(value);
  if (result.schema === "crew-brief/v3" && !("cut_plan" in result) && object(result.submission) && result.submission.schema === "director-plan/v1" && object(result.submission.brief) && result.submission.brief.schema === "crew-brief/v3" && Array.isArray(result.submission.brief.cut_plan) && (object(result.submission.brief.prompt_plan) || result.submission.brief.timing_owner === "dp-final-timing/v1")) {
    for (const key2 of ["brief_id", "brief_hash", "creative_workflow", "delivery_policy"]) {
      if (key2 in result && key2 in result.submission.brief && result[key2] !== result.submission.brief[key2]) {
        throw new Error(`\u5BFC\u6F14\u63D0\u4EA4\u5916\u5C42\u4E0E\u5185\u5C42\u8EAB\u4EFD\u51B2\u7A81\uFF1A${key2}`);
      }
    }
    result = { ...result, ...result.submission };
  }
  if (result.schema === "director-plan/v1" && !("brief" in result) && result.creative_workflow === "director-acting-dp/v1" && Array.isArray(result.cut_plan) && (object(result.prompt_plan) || result.timing_owner === "dp-final-timing/v1")) {
    result = { schema: "director-plan/v1", brief: { ...result, schema: "crew-brief/v3" } };
  }
  const brief = result.schema === "crew-brief/v3" ? result : result.schema === "director-plan/v1" && object(result.brief) ? result.brief : null;
  if (brief && object(brief.prompt_template) && brief.prompt_template.schema === "video-prompt-template/v2" && Array.isArray(brief.prompt_template.contexts)) {
    for (const context of brief.prompt_template.contexts) {
      if (!object(context) || !Array.isArray(context.references)) continue;
      for (const reference of context.references) {
        if (object(reference) && reference.tag == null) reference.tag = "";
      }
    }
  }
  if (brief && object(brief.blocking_plan) && brief.blocking_plan.schema === void 0 && Array.isArray(brief.blocking_plan.scenes) && Array.isArray(brief.blocking_plan.changes)) {
    brief.blocking_plan.schema = "actor-blocking/v1";
  }
  if (brief?.schema === "crew-brief/v3" && !("performance_blocks" in brief) && object(brief.acting_direction) && brief.acting_direction.schema === "acting-direction-handoff/v2" && Array.isArray(brief.acting_direction.performance_blocks)) {
    brief.performance_blocks = structuredClone(brief.acting_direction.performance_blocks);
  }
  if (result.schema === "director-plan/v1" && object(result.brief)) {
    const brief2 = result.brief;
    if (Array.isArray(brief2.cut_plan) && Array.isArray(brief2.director_shot_plan)) {
      const groups = /* @__PURE__ */ new Map();
      let cursor = 0, valid = true;
      for (const cut of brief2.cut_plan) {
        if (!object(cut)) {
          valid = false;
          break;
        }
        const shot = brief2.director_shot_plan.filter((s) => object(s) && s.shot_id === cut.director_shot_id);
        const duration = normalizeCrewSeconds(cut.duration);
        if (shot.length !== 1 || typeof duration !== "number" || duration <= 0 || typeof shot[0].start_seconds !== "number" || typeof shot[0].end_seconds !== "number" || cursor < shot[0].start_seconds || cursor + duration > shot[0].end_seconds) {
          valid = false;
          break;
        }
        const key2 = String(cut.director_shot_id), parts = groups.get(key2) || [];
        parts.push(cut);
        groups.set(key2, parts);
        cursor += duration;
      }
      if (valid && brief2.director_shot_plan.every((s) => object(s) && groups.has(String(s.shot_id)) && groups.get(String(s.shot_id)).reduce((sum, cut) => sum + Number(normalizeCrewSeconds(cut.duration)), 0) === Number(s.end_seconds) - Number(s.start_seconds))) {
        for (const parts of groups.values()) parts.forEach((cut, index) => {
          cut.segment_index = index + 1;
          cut.segment_count = parts.length;
        });
      }
    }
  }
  if (/^(cinematography|lighting|performance)-handoff\/v2$/.test(String(result.schema))) {
    const listLock = (item) => {
      if (typeof item.continuity_locks === "string" && item.continuity_locks.trim()) {
        item.continuity_locks = [item.continuity_locks];
      }
    };
    listLock(result);
    if ("total_duration" in result) result.total_duration = normalizeCrewSeconds(result.total_duration);
    if (Array.isArray(result.cuts)) for (const cut of result.cuts) {
      if (object(cut)) {
        listLock(cut);
        if ("duration" in cut) cut.duration = normalizeCrewSeconds(cut.duration);
      }
    }
  }
  return result;
}

// electron/kanban/videoPromptHeadings.ts
var ORIGINAL_CINEDANCE_VIDEO_PROMPT_HEADINGS = [
  "\u573A\u666F\u8BED\u5883 / SCENE CONTEXT",
  "\u5F53\u524D\u6709\u6548\u53C2\u8003\u7D20\u6750 / ACTIVE REFERENCES",
  "\u573A\u666F\u7A7A\u95F4\u5173\u7CFB\u56FE / LOCATION MAP",
  "\u9996\u5E27\u4E0E\u573A\u9762\u8C03\u5EA6 / FIRST FRAME AND SPATIAL BLOCKING",
  "\u955C\u5934\u5F62\u5F0F / FORMAT MODE",
  "\u955C\u5934\u5149\u5B66 / OPTICS",
  "\u6444\u5F71\u673A\u8BBE\u8BA1 / CAMERA",
  "\u52A8\u4F5C\u65F6\u5E8F / ACTION TIMING",
  "\u7269\u7406\u8868\u73B0 / PHYSICS",
  "\u706F\u5149\u8BBE\u8BA1 / LIGHTING",
  "\u58F0\u97F3 / AUDIO",
  "\u6B63\u5411\u63A7\u5236\u6761\u4EF6 / POSITIVE CONSTRAINTS"
];
var VIDEO_PROMPT_ENHANCEMENT_HEADINGS = [
  "\u8868\u6F14\u6307\u5BFC / PERFORMANCE DIRECTION",
  "\u98CE\u683C / STYLE",
  "\u8D28\u91CF / QUALITY"
];
var VIDEO_PROMPT_SECTION_HEADINGS = [
  ...ORIGINAL_CINEDANCE_VIDEO_PROMPT_HEADINGS.slice(0, 8),
  VIDEO_PROMPT_ENHANCEMENT_HEADINGS[0],
  ...ORIGINAL_CINEDANCE_VIDEO_PROMPT_HEADINGS.slice(8, 11),
  VIDEO_PROMPT_ENHANCEMENT_HEADINGS[1],
  VIDEO_PROMPT_ENHANCEMENT_HEADINGS[2],
  ORIGINAL_CINEDANCE_VIDEO_PROMPT_HEADINGS[11]
];

// electron/kanban/videoUnitPlanning.ts
function unitSpeakers(value) {
  if ("audible_speakers" in value) {
    if ("audible_speaker" in value || !Array.isArray(value.audible_speakers) || value.audible_speakers.some((v) => typeof v !== "string" || !v.trim())) return null;
    const names = value.audible_speakers.map((v) => String(v).trim());
    return new Set(names).size === names.length ? names : null;
  }
  return typeof value.audible_speaker === "string" ? value.audible_speaker.trim() ? [value.audible_speaker.trim()] : [] : null;
}
function planVideoUnitPartitions(shots, limit, forbiddenBoundaryTimes = /* @__PURE__ */ new Set()) {
  const plans = Array.from({ length: shots.length + 1 }, () => []);
  plans[shots.length] = [{ shot_groups: [], durations: [], cost: 0 }];
  const total = shots.reduce((sum, s) => sum + s.duration_seconds, 0);
  if (shots.some((s) => !Number.isInteger(s.duration_seconds) || s.duration_seconds <= 0)) return [];
  let elapsed = 0;
  const ends = shots.map((s) => elapsed += s.duration_seconds);
  for (let i = shots.length - 1; i >= 0; i--) {
    let duration = 0;
    const candidates = [];
    for (let j = i; j < shots.length; j++) {
      duration += shots[j].duration_seconds;
      if (duration > limit) break;
      if (duration < 3 && total >= 3) continue;
      if (j < shots.length - 1 && forbiddenBoundaryTimes.has(ends[j])) continue;
      for (const suffix of plans[j + 1]) candidates.push({
        shot_groups: [shots.slice(i, j + 1).map((s) => s.shot_id), ...suffix.shot_groups],
        durations: [duration, ...suffix.durations],
        cost: (limit - duration) ** 2 + suffix.cost
      });
    }
    candidates.sort((a, b) => a.durations.length - b.durations.length || a.cost - b.cost);
    plans[i] = candidates.slice(0, 3);
  }
  return plans[0].map(({ shot_groups, durations }) => ({ shot_groups, durations }));
}
function section(prompt, index) {
  const start = prompt.indexOf(VIDEO_PROMPT_SECTION_HEADINGS[index]);
  if (start < 0) return "";
  const end = prompt.indexOf(VIDEO_PROMPT_SECTION_HEADINGS[index + 1] || "\0", start + 1);
  return prompt.slice(start + VIDEO_PROMPT_SECTION_HEADINGS[index].length, end < 0 ? void 0 : end);
}
function validateUnitPerformanceCoverage(variants, blocks, issues, taskId) {
  const compact = (v) => v.replace(/\s/gu, "");
  for (const variant of ["15s", "30s"]) {
    let start = 0;
    variants[variant].forEach((unit, index) => {
      const end = start + unit.duration_seconds, path2 = `finalTask.result.variants.${variant}[${index}].prompt`;
      const expectedLines = /* @__PURE__ */ new Map();
      for (const block of blocks) {
        const from = Number(block.start_seconds), to = Number(block.end_seconds);
        if (from >= end || to <= start) continue;
        if ((block.kind === "dialogue" || block.cut_forbidden) && (from < start || to > end)) {
          issues.push({
            code: "video_unit_splits_performance",
            path: path2,
            taskId,
            message: sourceText("theGenerationBoundaryCutsOffSCompleteDialogue", { value1: block.block_id })
          });
        }
        if (block.kind === "dialogue" && block.text && from >= start && to <= end) {
          const line = compact(block.text);
          if (line) expectedLines.set(line, (expectedLines.get(line) || 0) + 1);
        }
      }
      const audio = compact(section(unit.prompt, 11));
      for (const [line, count] of expectedLines) if (audio.split(line).length - 1 < count) {
        issues.push({
          code: "video_unit_dialogue_missing",
          path: path2,
          taskId,
          message: sourceText("preserveAllDialogueAndRepetitionsVerbatimInThe", { value1: line })
        });
      }
      start = end;
    });
  }
}

// electron/shared/crewSoundPolicy.ts
var CREW_SOUND_POLICY = "\u4E0D\u4F7F\u7528\u80CC\u666F\u97F3\u4E50\u6216\u8FDE\u7EED\u914D\u4E50\uFF1B\u4FDD\u7559\u5BF9\u767D\u3001\u547C\u5438\u3001\u73AF\u5883\u58F0\u4E0E\u52A8\u4F5C\u62DF\u97F3\u3002\u5141\u8BB8\u56F4\u7ED5\u5177\u4F53\u52A8\u4F5C\u3001\u63ED\u793A\u6216\u60C5\u7EEA\u8F6C\u6298\u4F7F\u7528\u77ED\u6682\u7684\u975E\u65CB\u5F8B\u6027\u7D27\u5F20\u94FA\u9648\u97F3\u6548\uFF0C\u4EE5\u53CA\u77ED\u4FC3\u3001\u5B64\u7ACB\u7684\u620F\u5267\u91CD\u97F3\uFF08\u5982\u5355\u6B21\u9F13\u51FB\u3001\u4F4E\u9891\u51B2\u51FB\u3001\u91D1\u5C5E\u649E\u51FB\uFF09\u3002\u94FA\u9648\u968F\u8BE5\u4E8B\u4EF6\u6536\u675F\uFF0C\u91CD\u97F3\u5728\u660E\u786E\u89E6\u53D1\u70B9\u51FA\u73B0\u540E\u8FC5\u901F\u8870\u51CF\uFF1B\u4E0D\u5F62\u6210\u65CB\u5F8B\u3001\u548C\u58F0\u8FDB\u884C\u3001\u8FDE\u7EED\u8282\u62CD\u6216\u8D2F\u7A7F\u5168\u6BB5\u7684\u97F3\u4E50\u94FA\u5E95\uFF0C\u4E0D\u5FAA\u73AF\uFF0C\u4E0D\u906E\u76D6\u5BF9\u767D\u4E0E\u5173\u952E\u52A8\u4F5C\u97F3\u3002\u6309\u5267\u60C5\u9700\u8981\u4F7F\u7528\uFF0C\u975E\u6BCF\u955C\u5FC5\u52A0\u3002";
var CREW_SOUND_POLICY_FIELD = "\u56FA\u5B9A\u58F0\u97F3\u89C4\u5219 / Fixed Sound Policy";

// electron/shared/crewPromptPresentation.ts
var CREW_FRAME_PARTS = ["\u7B2C\u4E00\u90E8\u5206\uFF1A\u57FA\u7840\u8BBE\u5B9A\u4E0E\u672C\u6BB5\u8D77\u59CB\u72B6\u6001", "\u7B2C\u4E8C\u90E8\u5206\uFF1A\u9010\u955C\u63CF\u8FF0"];
var CREW_FRAME_GLOBAL_HEADINGS = [
  "\u5206\u955C\u987A\u573A / Shot List Overview",
  "\u573A\u666F\u4E0E\u89D2\u8272\u8BBE\u5B9A / Set & Character Setup (Active References)",
  "\u73B0\u573A\u6C14\u6C1B\u4E0E\u73AF\u5883\u6D3B\u52A8 / Atmosphere & Environmental Activity",
  "\u573A\u9762\u8C03\u5EA6\u57FA\u51C6\u4E0E\u672C\u6BB5\u8D77\u59CB\u72B6\u6001 / Master Blocking & Initial State",
  "\u58F0\u97F3\u8BBE\u8BA1 / Sound Design"
];
var CREW_INITIAL_STATE_FIELD = "\u672C\u6BB5\u8D77\u59CB\u7AD9\u4F4D\u4E0E\u72B6\u6001 / Initial Positions & State";
var CREW_FRAME_SHOT_GROUPS = [
  "\u8D77\u5E45\u753B\u9762 / Opening Frame",
  "\u8FD0\u955C\u4E0E\u7126\u70B9 / Camera Movement & Focus",
  "\u843D\u5E45\u753B\u9762 / Ending Frame",
  "\u58F0\u97F3\u7EC6\u8282 / Sound Details",
  "\u706F\u5149\u8BBE\u8BA1 / Lighting"
];
var CREW_FRAME_SHOT_FIELDS = [
  "\u673A\u4F4D\u4E0E\u89D2\u5EA6",
  "\u666F\u522B\u4E0E\u6784\u56FE",
  "\u524D\u666F / Foreground",
  "\u4E2D\u95F4\u5C42 / Middle Ground",
  "\u80CC\u666F / Background",
  "\u8D77\u59CB\u72B6\u6001",
  "\u52A8\u4F5C\u4E0E\u8868\u6F14 / Action & Performance",
  "\u955C\u5934\u7C7B\u578B",
  "\u6444\u5F71\u673A\u8FD0\u52A8\u4E0E\u53D8\u7126",
  "\u7126\u70B9\u8C03\u5EA6",
  "\u7ED3\u675F\u6784\u56FE\u4E0E\u72B6\u6001",
  "\u62DF\u97F3 / \u58F0\u753B\u5173\u7CFB",
  "\u57FA\u7840\u5E03\u5149",
  "\u5149\u5F71\u53D8\u5316"
];
var CREW_WORLD_START = "\u672C\u6BB5\u8D77\u59CB\u72B6\u6001 / Initial World State";
var CREW_WORLD_SETUP = "\u7B2C\u4E00\u90E8\u5206\uFF1A\u672C\u6BB5\u8BBE\u5B9A";
var CREW_WORLD_END = "\u7B2C\u4E09\u90E8\u5206\uFF1A\u672C\u6BB5\u7ED3\u675F\u72B6\u6001";
var CREW_WORLD_PARTS = [CREW_WORLD_SETUP, CREW_FRAME_PARTS[1], CREW_WORLD_END];
var CREW_WORLD_FIELDS = ["\u573A\u666F", "\u56FA\u5B9A\u7A7A\u95F4\u53C2\u7167", "\u4EBA\u7269\u7AD9\u4F4D\u4E0E\u72B6\u6001", "\u9053\u5177\u4F4D\u7F6E\u4E0E\u72B6\u6001", "\u5149\u7167", "\u73AF\u5883", "\u73B0\u573A\u58F0", "\u5BF9\u767D\u8FDB\u5EA6"];
var CREW_WORLD_GLOBAL_HEADINGS = [
  CREW_FRAME_GLOBAL_HEADINGS[0],
  CREW_FRAME_GLOBAL_HEADINGS[1],
  CREW_WORLD_START,
  CREW_FRAME_GLOBAL_HEADINGS[4]
];
var CREW_WORLD_SHOT_FIELDS = CREW_FRAME_SHOT_FIELDS.flatMap((field2) => field2 === "\u8D77\u59CB\u72B6\u6001" ? [] : field2 === "\u7ED3\u675F\u6784\u56FE\u4E0E\u72B6\u6001" ? ["\u7ED3\u675F\u6784\u56FE", "\u72B6\u6001\u53D8\u5316"] : [field2]);

// electron/kanban/swsPromptLayout.ts
var VIDEO_TEMPLATE_HEADINGS = [
  "\u5267\u60C5\u6982\u8FF0 / Scene Summary",
  "\u5F53\u524D\u6709\u6548\u53C2\u8003\u7D20\u6750 / ACTIVE REFERENCES",
  "\u73AF\u5883\u6C1B\u56F4\u4E0E\u7A7A\u95F4\u5C42\u6B21 / Atmosphere & Spatial Layers",
  "\u58F0\u97F3 / AUDIO",
  "\u5168\u573A\u7A7A\u95F4\u57FA\u51C6 / Master Spatial Blocking"
];
var VIDEO_TEMPLATE_V2_HEADINGS = [
  "\u5206\u955C\u987A\u573A / Shot List Overview",
  "\u573A\u666F\u4E0E\u89D2\u8272\u8BBE\u5B9A / Set & Character Setup (Active References)",
  "\u73B0\u573A\u6C14\u6C1B\u4E0E\u73AF\u5883\u6D3B\u52A8 / Atmosphere & Environmental Activity",
  "\u573A\u9762\u8C03\u5EA6 / Master Blocking",
  "\u58F0\u97F3\u8BBE\u8BA1 / Sound Design"
];
var VIDEO_TEMPLATE_V2_PARTS = ["\u7B2C\u4E00\u90E8\u5206\uFF1A\u5168\u573A\u5168\u5C40\u8BBE\u5B9A", "\u7B2C\u4E8C\u90E8\u5206\uFF1A\u9010\u955C\u63CF\u8FF0"];
var knownParts = /* @__PURE__ */ new Set([...CREW_WORLD_PARTS, ...CREW_FRAME_PARTS, ...VIDEO_TEMPLATE_V2_PARTS]);
var VIDEO_TEMPLATE_HANDHELD = "\u624B\u6301\u62CD\u6444\uFF0C\u6643\u52A8\u5F3A\u5EA6\u968F\u5267\u60C5\u53D8\u5316\u3002";
var VIDEO_TEMPLATE_LEGACY_HANDHELD = "\u624B\u6301\u62CD\u6444\uFF0C\u753B\u9762\u4FDD\u6301\u8F7B\u5FAE\u7684\u547C\u5438\u611F\u6643\u52A8\u3002";
var VIDEO_TEMPLATE_NO_MUSIC = "\u4E0D\u8981\u51FA\u73B0\u97F3\u4E50\uFF0C\u4E0D\u8981\u914D\u4E50";
var VIDEO_TEMPLATE_FIRST_FRAME = "\u753B\u9762\u8D77\u5E45\u9996\u5E27\u53C2\u8003@\u9996\u5E27\u56FE\u7247";
var headingText = (line) => line.trim().replace(/^#{1,6}\s+/u, "").replace(/\s+#+$/u, "").trim().replace(/\s*\/\s*/gu, " / ");
function hasFields(body, expected) {
  const fields = body.split("\n").flatMap((line) => {
    const match = line.match(/^\s*-\s+([^：:]+)[：:]\s*(.*)$/u);
    return match ? [{ name: headingText(match[1]), value: match[2].trim() }] : [];
  });
  let previous = -1;
  return expected.every((name) => {
    const indexes = fields.flatMap((field2, index) => field2.name === name ? [index] : []);
    if (indexes.length !== 1 || indexes[0] <= previous || !fields[indexes[0]].value) return false;
    previous = indexes[0];
    return true;
  });
}
function hasFixedSoundPolicy(body) {
  return body.split("\n").some((line) => line.trim() === `- ${CREW_SOUND_POLICY_FIELD}\uFF1A${CREW_SOUND_POLICY}`);
}
function hasV2Sound(body) {
  return body.includes(CREW_SOUND_POLICY_FIELD) ? hasFixedSoundPolicy(body) && hasFields(body, [CREW_SOUND_POLICY_FIELD, "\u73AF\u5883\u58F0 / Ambience"]) && !body.includes("\u914D\u4E50 / Score") : hasFields(body, ["\u914D\u4E50 / Score", "\u73AF\u5883\u58F0 / Ambience"]);
}
function parseVideoTemplate(source) {
  const marks = [];
  let offset = 0;
  for (const line of source.split("\n")) {
    const heading = headingText(line);
    if (VIDEO_TEMPLATE_HEADINGS.includes(heading) || /^镜头\d+ /u.test(heading)) {
      marks.push({ heading: line, start: offset, contentStart: offset + line.length + 1 });
    } else if (knownParts.has(heading) || /^#{1,6}\s+/u.test(line)) return null;
    offset += line.length + 1;
  }
  if (marks.length < 6 || marks[0].start !== 0 || marks.slice(0, 5).some((mark, index) => headingText(mark.heading) !== VIDEO_TEMPLATE_HEADINGS[index])) return null;
  const shots = marks.slice(5);
  if (shots.some((mark, index) => {
    const number = String(index + 1).padStart(2, "0");
    return headingText(mark.heading) !== `\u955C\u5934${number} / Shot ${number}`;
  })) return null;
  const sections = marks.map((mark, index) => {
    const end = marks[index + 1]?.start ?? source.length;
    return { heading: mark.heading, body: source.slice(mark.contentStart, end).trim(), start: mark.start, end };
  });
  if (sections.some((section2) => !section2.body)) return null;
  if (!hasFields(sections[2].body, ["\u7A7A\u6C14\u4E0E\u5929\u6C14\u6548\u679C", "\u573A\u666F\u5143\u7D20\u4E0E\u73AF\u5883\u6D3B\u52A8", "\u524D\u666F\u5B89\u6392\u4E0E\u7A7A\u95F4\u5C42\u6B21"]) || !hasFields(sections[4].body, ["\u4EBA\u7269\u7AD9\u4F4D\u4E0E\u7A7A\u95F4\u5173\u7CFB / Positions & Spatial Relationships", "\u8F74\u7EBF\u57FA\u51C6 / 180-Degree Rule", "\u89C6\u7EBF\u57FA\u51C6 / Master Eye-lines"])) return null;
  if (!(sections[3].body.includes(VIDEO_TEMPLATE_NO_MUSIC) || sections[3].body.includes(CREW_SOUND_POLICY)) || !hasFields(sections[3].body, ["\u56FA\u5B9A\u8981\u6C42", "\u8DE8\u955C\u5934\u8D2F\u7A7F\u58F0 / Continuous Ambience"]) || !/^- 镜头专属声音\s*\/\s*Shot-specific Sound\s*[：:]\s*$/mu.test(sections[3].body)) return null;
  if (source.split("@\u9996\u5E27\u56FE\u7247").length !== 2) return null;
  for (const [index, section2] of sections.slice(5).entries()) {
    const firstLine = section2.body.split("\n")[0];
    const time = firstLine.match(/^-\s+\d+(?:\.\d+)?s\s*[–—-]\s*\d+(?:\.\d+)?s（\d+(?:\.\d+)?秒）(.*)$/u);
    if (!time || !["", VIDEO_TEMPLATE_HANDHELD, VIDEO_TEMPLATE_LEGACY_HANDHELD].includes(time[1].trim())) return null;
    if (!hasFields(section2.body, [
      "\u955C\u5934\u4E0E\u666F\u6DF1 / Lens & Depth of Field",
      "\u666F\u522B\u4E0E\u6784\u56FE",
      "\u955C\u5934\u8FD0\u52A8",
      ...index === 0 ? ["\u8D77\u5E45\u53C2\u8003"] : [],
      "\u843D\u5E45\u6784\u56FE",
      "\u4EBA\u7269\u52A8\u4F5C\u4E0E\u8868\u6F14 / Character Action & Performance",
      "\u57FA\u7840\u5E03\u5149",
      "\u5149\u5F71\u72B6\u6001\u4E0E\u53D8\u5316"
    ]) || !/^- 镜头构图与运动\s*\/\s*Framing & Camera Movement\s*[：:]\s*$/mu.test(section2.body) || !/^- 照明设计\s*\/\s*Lighting Design\s*[：:]\s*$/mu.test(section2.body)) return null;
    if (!["\u524D\u666F\uFF1A", "\u4E2D\u666F\uFF1A", "\u540E\u666F\uFF1A"].every((label) => section2.body.includes(label)) || /- 人物动作 \/|表演提示与镜头配合 \//u.test(section2.body)) return null;
    const number = String(index + 1).padStart(2, "0");
    if (!new RegExp(`^\\s+- \u955C\u5934${number}\\s*[\uFF1A:]\\s*\\S`, "mu").test(sections[3].body)) return null;
    if (index === 0 ? !section2.body.includes(`\u8D77\u5E45\u53C2\u8003\uFF1A${VIDEO_TEMPLATE_FIRST_FRAME}`) : /@首帧图片|^\s*-\s*起幅参考\s*[：:]/mu.test(section2.body)) return null;
  }
  return {
    template: "video-prompt-template/v2",
    layoutVersion: 1,
    mode: shots.length === 1 ? "single" : "multi",
    sections,
    references: sections[1],
    environment: sections[2],
    sound: sections[3],
    timing: sections.slice(5)
  };
}
var v2HeadingText = (line) => headingText(line).replace(/^\d+[.、)]\s*/u, "");
function parseVideoTemplateV2(source, openingFrame = false, world = false) {
  const headings = world ? CREW_WORLD_GLOBAL_HEADINGS : openingFrame ? CREW_FRAME_GLOBAL_HEADINGS : VIDEO_TEMPLATE_V2_HEADINGS;
  const partHeadings = world ? CREW_WORLD_PARTS : openingFrame ? CREW_FRAME_PARTS : VIDEO_TEMPLATE_V2_PARTS;
  const marks = [];
  const parts = [];
  let offset = 0;
  for (const line of source.split("\n")) {
    const heading = v2HeadingText(line);
    if (headings.includes(heading) || /^镜头\d+ /u.test(heading)) {
      marks.push({ heading: line, start: offset, contentStart: offset + line.length + 1 });
    } else if (knownParts.has(heading)) {
      const part = world && heading === CREW_FRAME_PARTS[0] ? CREW_WORLD_PARTS[0] : heading;
      if (!partHeadings.includes(part)) return null;
      parts.push({ heading: part, start: offset, end: offset + line.length + 1 });
    } else if (/^#{1,6}\s+/u.test(line)) return null;
    offset += line.length + 1;
  }
  const shotStart = headings.length;
  if (marks.length <= shotStart || marks.slice(0, shotStart).some((mark, index) => v2HeadingText(mark.heading) !== headings[index])) return null;
  const firstPart = parts.find((part) => part.heading === partHeadings[0]);
  const secondPart = parts.find((part) => part.heading === partHeadings[1]);
  const endPart = world ? parts.find((part) => part.heading === CREW_WORLD_END) : void 0;
  if (world && (!firstPart || !secondPart || !endPart || endPart.start <= marks[marks.length - 1].contentStart || !hasFields(source.slice(endPart.end), CREW_WORLD_FIELDS))) return null;
  if (parts.length !== Number(Boolean(firstPart)) + Number(Boolean(secondPart)) + Number(Boolean(endPart)) || (firstPart ? firstPart.start !== 0 || source.slice(firstPart.end, marks[0].start).trim() !== "" : marks[0].start !== 0) || secondPart && (secondPart.start < marks[shotStart - 1].contentStart || secondPart.end > marks[shotStart].start || source.slice(secondPart.end, marks[shotStart].start).trim() !== "")) return null;
  const shots = marks.slice(shotStart);
  if (shots.some((mark, index) => {
    const number = String(index + 1).padStart(2, "0");
    return !new RegExp(`^\u955C\u5934${number} / Shot ${number}[\uFF1A:]\\s*\\S`, "u").test(v2HeadingText(mark.heading));
  })) return null;
  const sections = marks.map((mark, index) => {
    const next = marks[index + 1]?.start ?? source.length;
    const end = parts.find((part) => part.start >= mark.contentStart && part.start < next)?.start ?? next;
    return { heading: mark.heading, body: source.slice(mark.contentStart, end).trim(), start: mark.start, end };
  });
  const sound = sections[shotStart - 1];
  if (sections.some((section2) => !section2.body) || source.split("@\u9996\u5E27\u56FE\u7247").length > 2) return null;
  if (world) {
    if (!hasFields(sections[2].body, CREW_WORLD_FIELDS) || !hasFixedSoundPolicy(sound.body)) return null;
  } else if (!hasFields(sections[2].body, ["\u7A7A\u6C14\u4E0E\u5929\u6C14\u6548\u679C"]) || !hasFields(sections[3].body, [openingFrame ? CREW_INITIAL_STATE_FIELD : "\u4EBA\u7269\u7AD9\u4F4D\u4E0E\u7A7A\u95F4\u5173\u7CFB / Positions & Spatial Relationships", "\u8F74\u7EBF\u57FA\u51C6 / 180-Degree Rule", "\u89C6\u7EBF\u57FA\u51C6 / Master Eye-lines"]) || !hasV2Sound(sound.body)) return null;
  const timing = sections.slice(shotStart);
  if (source.includes("@\u9996\u5E27\u56FE\u7247") && !timing[0].body.includes("@\u9996\u5E27\u56FE\u7247")) return null;
  for (const [index, section2] of timing.entries()) {
    if (!/^-\s+\d+(?:\.\d+)?s\s*[–—-]\s*\d+(?:\.\d+)?s（\d+(?:\.\d+)?秒）$/u.test(section2.body.split("\n")[0])) return null;
    if (!hasFields(section2.body, world ? CREW_WORLD_SHOT_FIELDS : openingFrame ? CREW_FRAME_SHOT_FIELDS : [
      "\u7126\u6BB5\u4E0E\u666F\u6DF1",
      "\u7126\u70B9\u8C03\u5EA6",
      "\u673A\u4F4D\u4E0E\u89D2\u5EA6",
      "\u955C\u5934\u8FD0\u52A8",
      "\u8D77\u5E45\u53C2\u8003",
      "\u666F\u522B\u4E0E\u5C42\u6B21",
      "\u843D\u5E45\u6784\u56FE",
      "\u52A8\u4F5C\u4E0E\u8868\u6F14 / Action & Performance",
      "\u62DF\u97F3 / \u58F0\u753B\u5173\u7CFB",
      "\u57FA\u7840\u5E03\u5149",
      "\u5149\u5F71\u53D8\u5316"
    ])) return null;
    const groups = openingFrame ? CREW_FRAME_SHOT_GROUPS : [
      "\u7126\u6BB5\u4E0E\u7126\u70B9 / Lens & Focus",
      "\u673A\u4F4D\u4E0E\u8FD0\u955C / Camera Position & Movement",
      "\u666F\u522B\u4E0E\u6784\u56FE / Shot Size & Composition",
      "\u58F0\u97F3\u7EC6\u8282 / Sound Details",
      "\u706F\u5149\u8BBE\u8BA1 / Lighting"
    ];
    const groupLines = section2.body.split("\n").filter((line) => /^- .+[：:]\s*$/u.test(line)).map((line) => headingText(line.slice(2).replace(/[：:]\s*$/u, "")));
    if (JSON.stringify(groupLines) !== JSON.stringify(groups) || !openingFrame && !["\u524D\u666F\uFF1A", "\u4E2D\u666F\uFF1A", "\u540E\u666F\uFF1A"].every((label) => section2.body.includes(label)) || openingFrame && !/^  - 空间层次 \/ Spatial Layers[：:]\s*$/mu.test(section2.body)) return null;
    const opening = section2.body.split("\n").find((line) => /^\s*-\s*(?:起幅参考|起始状态)[：:]/u.test(line)) ?? "";
    const frameBindings = section2.body.split("\n").filter((line) => /^\s*-\s*首帧(?:素材|绑定)[：:]/u.test(line));
    if (frameBindings.length > 1 || frameBindings.length && (!hasFields(section2.body, [frameBindings[0].includes("\u9996\u5E27\u7D20\u6750") ? "\u9996\u5E27\u7D20\u6750" : "\u9996\u5E27\u7ED1\u5B9A"]) || index > 0)) return null;
    if (index > 0 && section2.body.includes("@\u9996\u5E27\u56FE\u7247")) return null;
    if (index === 0 && section2.body.includes("@\u9996\u5E27\u56FE\u7247") && !opening.includes(VIDEO_TEMPLATE_FIRST_FRAME) && !frameBindings.some((line) => line.includes(VIDEO_TEMPLATE_FIRST_FRAME))) return null;
  }
  if (endPart) sections.push({ heading: endPart.heading, start: endPart.start, end: source.length, body: source.slice(endPart.end).trim() });
  return {
    template: "video-prompt-template/v2",
    layoutVersion: world ? 3 : 2,
    mode: shots.length === 1 ? "single" : "multi",
    sections,
    references: sections[1],
    environment: sections[2],
    sound,
    timing
  };
}
function parseSwsPromptLayout(value) {
  const source = value.replace(/\r\n/g, "\n");
  if (!source || source !== source.trim()) return null;
  return parseVideoTemplateV2(source, true, true) ?? parseVideoTemplateV2(source, true) ?? parseVideoTemplateV2(source) ?? parseVideoTemplate(source);
}
function swsSoundValid(layout) {
  return Boolean(layout && (layout.layoutVersion === 3 ? hasFixedSoundPolicy(layout.sound.body) : layout.layoutVersion === 2 ? hasV2Sound(layout.sound.body) : layout.sound.body.includes(VIDEO_TEMPLATE_NO_MUSIC) || layout.sound.body.includes(CREW_SOUND_POLICY)));
}
function diagnoseSwsPromptLayout(value) {
  if (parseSwsPromptLayout(value)) return null;
  if (!value.trim()) return { code: "video_unit_prompt_empty", message: sourceText("completeThePromptUsingTheCurrentTemplate") };
  if (value !== value.trim()) return { code: "video_unit_prompt_whitespace", message: sourceText("promptsMustNotStartOrEndWithWhitespace") };
  return { code: "video_unit_prompt_layout", message: sourceText("keepTheFullTemplateOutlineFiveGlobalSections") };
}

// electron/kanban/videoPromptPackage.ts
var HAN_CHARACTER = new RegExp("\\p{Script=Han}", "u");
var REFERENCE_TAG = assetReferenceTagRegex();
var TOP_LEVEL_KEYS = ["first_actor", "schema", "script_title", "shots", "variants"];
var TOP_LEVEL_ALLOWED_KEYS = /* @__PURE__ */ new Set([...TOP_LEVEL_KEYS, "staging_assets", "target_duration_seconds", "delivery_warnings"]);
var SHOT_KEYS = ["audible_speaker", "duration_seconds", "shot_id"];
var UNIT_KEYS = ["audible_speaker", "duration_seconds", "prompt", "shot_ids", "unit_id"];
var CONTEXT_LEAK_PATTERNS = [
  {
    label: sourceText("crossUnitChineseReferences"),
    pattern: /(?:同一场(?:景|戏)?|上段(?:画面|镜头|提示词|视频|片段|内容|结尾|结束|生成)|(?:上|前)(?:一|一个)(?:次)?(?:生成)?(?:单元|片段|条(?:提示词|视频|记录|生成|内容)|镜头|镜)|(?:上|前)(?:一|一个)(?:次)?生成段|上一段|(?:承接|延续|沿用|接续|相较于|相比于|比|与|从)前一段|前一段(?:画面|镜头|提示词|视频|结尾|结束|里|中)|(?:上|前)(?:一)?次生成|(?:承接|延续|沿用)(?:上段|前段|上一镜|前一镜|上一个镜头|前一个镜头)|与(?:上段|前段|上一镜|前一镜|上一个镜头|前一个镜头).{0,12}一致|第[二三四五六七八九十\d]+(?:个生成单元|生成段|段))/gu
  },
  {
    label: sourceText("crossUnitEnglishReferences"),
    pattern: /\b(?:continuation|continues?\s+from|same\s+as\s+(?:before|previous(?:\s+(?:shot|segment|frame))?)|(?:previous|preceding|prior|last)\s+(?:generated\s+|generation\s+)?(?:shot|segment|frame|clip|unit|generation)|as\s+above|segment\s+[2-9]\d*\s*(?:\/\s*\d+)?)\b/giu
  }
];
var TIME_RANGE = /(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)\s*(?:秒|s)?\s*(?:—|–|-|至|到|~|～|→|to)\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)\s*(?:秒|s)?/giu;
function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function hasExactKeys(record5, expected) {
  const actual = Object.keys(record5).sort();
  return actual.length === expected.length && actual.every((key2, index) => key2 === expected[index]);
}
function issue(issues, taskId, code, path2, message) {
  issues.push({ code, path: path2, message, taskId });
}
function parseJsonObject(result) {
  if (typeof result !== "string") return null;
  const source = result.trim();
  if (!source.startsWith("{") || !source.endsWith("}")) return null;
  try {
    const value = JSON.parse(source);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}
function promptStructureValid(prompt) {
  return parseSwsPromptLayout(prompt) !== null;
}
function normalizePromptLayout(value) {
  return value.replace(/\r\n/g, "\n").trim();
}
function promptSection(prompt, index) {
  const headings = VIDEO_PROMPT_SECTION_HEADINGS;
  if (!prompt.startsWith(headings[0])) return "";
  const heading = headings[index];
  const next = headings[index + 1];
  const start = prompt.indexOf(heading);
  if (start < 0) return "";
  const contentStart = start + heading.length;
  const end = next ? prompt.indexOf(next, contentStart) : prompt.length;
  return end < 0 ? "" : prompt.slice(contentStart, end).trim();
}
function contextLeakTerms(prompt) {
  const instructions = prompt.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, "");
  const matches = [];
  for (const { pattern } of CONTEXT_LEAK_PATTERNS) {
    for (const match of instructions.matchAll(new RegExp(pattern.source, pattern.flags))) {
      if (match[0]?.trim()) matches.push(match[0].trim());
    }
  }
  if (parseSwsPromptLayout(prompt)?.template) {
    for (const match of instructions.matchAll(new RegExp(CREW_TEMPLATE_PROSE_DEPENDENCY.source, "gu"))) matches.push(match[0]);
  }
  return [...new Set(matches)];
}
function timeSeconds(token) {
  const parts = token.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}
function validateUnitIsolation(prompt, duration, issues, taskId, path2, sourceDurations) {
  const leaked = contextLeakTerms(prompt);
  if (leaked.length > 0) {
    issues.push({
      code: "video_unit_context_leak",
      severity: "warning",
      path: path2,
      message: sourceText("everyGenerationUnitMustBeSelfContainedAnd", { value1: leaked.join("\u3001") }),
      taskId
    });
  }
  const sws = parseSwsPromptLayout(prompt);
  const timingSections = sws ? sws.timing.map((section2) => section2.body) : [promptSection(prompt, 7)];
  const timingDeclarations = sws?.template ? timingSections.map((timing) => timing.split(/\r?\n/u)[0]) : timingSections;
  const unquoted = timingDeclarations.reduce((source, timing) => source.replace(timing, ""), prompt).replace(/“[^”]*”|‘[^’]*’|"[^"\n]*"/gu, "");
  const outsideRanges = [...unquoted.matchAll(new RegExp(TIME_RANGE.source, TIME_RANGE.flags))].filter((match) => {
    const before = unquoted[(match.index ?? 0) - 1] || "";
    if (/[\d.:/]/u.test(before)) return false;
    const after = unquoted[(match.index ?? 0) + match[0].length] || "";
    const seconds = /秒|s\s*(?:[—–\-至到~～→]|to|$)/iu.test(match[0]) && !(/s\s*$/iu.test(match[0]) && /[a-z]/iu.test(after));
    const clock = /^\d+(?::\d{2}){1,2}(?:\.\d+)?$/u;
    return seconds || clock.test(match[1]) && clock.test(match[2]);
  }).filter((match) => (timeSeconds(match[1]) ?? -1) > duration || (timeSeconds(match[2]) ?? -1) > duration).map((match) => match[0].trim());
  const outsideEvents = [...unquoted.matchAll(/(?<![\d./])\b(\d+(?:\.\d+)?)\s*秒\s*(?:处|时|硬切|切镜|开始|结束)/gu)].filter((match) => Number(match[1]) > duration).map((match) => match[0].trim());
  if (outsideRanges.length || outsideEvents.length) {
    issue(
      issues,
      taskId,
      "video_unit_section_timing_not_local",
      path2,
      `\u6B63\u6587\u6BCF\u4E2A\u680F\u76EE\u90FD\u53EA\u4F7F\u7528\u672C\u5355\u51430\u2014${duration}\u79D2\u65F6\u7801\uFF1B\u9996\u672B\u5E27\u53EA\u5199\u5F53\u524D\u53EF\u89C1\u72B6\u6001\uFF0C\u706F\u5149\u3001\u6444\u5F71\u548C\u6B63\u5411\u7EA6\u675F\u4E0D\u5F97\u6B8B\u7559\u6574\u573A\u65F6\u7801\u3002\u547D\u4E2D\uFF1A${[.../* @__PURE__ */ new Set([...outsideRanges, ...outsideEvents])].slice(0, 5).join("\u3001")}`
    );
    return false;
  }
  const ranges = timingSections.flatMap((timing) => {
    const source = sws ? sws.template ? timing.split(/\r?\n/u)[0] : timing.split(/\r?\n/u).find((line) => /镜头时长\s*\/\s*Duration/u.test(line)) ?? "" : timing;
    return [...source.matchAll(new RegExp(TIME_RANGE.source, TIME_RANGE.flags))].map((match) => ({ start: timeSeconds(match[1]), end: timeSeconds(match[2]) }));
  });
  if (sws?.template && timingSections.some((timing, index) => {
    const declared = timing.split(/\r?\n/u)[0].match(/（(\d+(?:\.\d+)?)秒）/u);
    const range = ranges[index];
    return !declared || !range || range.start === null || range.end === null || Math.abs(Number(declared[1]) - (range.end - range.start)) > 1e-6;
  })) {
    issue(issues, taskId, "video_unit_timing_mismatch", `${path2}.ACTION_TIMING`, "\u955C\u5934\u62EC\u53F7\u5185\u65F6\u957F\u5FC5\u987B\u7B49\u4E8E\u8BE5\u955C\u5934\u7ED3\u675F\u65F6\u95F4\u51CF\u5F00\u59CB\u65F6\u95F4");
    return false;
  }
  if (ranges.length === 0) {
    issue(issues, taskId, "video_unit_timing_missing", `${path2}.ACTION_TIMING`, "\u52A8\u4F5C\u65F6\u95F4\u8F74\u5FC5\u987B\u4F7F\u7528\u5F53\u524D\u751F\u6210\u5355\u5143\u7684\u672C\u5730\u65F6\u95F4\uFF0C\u81F3\u5C11\u5305\u542B\u4E00\u4E2A\u4ECE 0 \u79D2\u5F00\u59CB\u7684\u65F6\u95F4\u533A\u95F4");
    return false;
  }
  const validRanges = ranges.every(({ start, end }) => start !== null && end !== null && start >= 0 && start < end && end <= duration);
  const firstStartsAtZero = ranges[0].start === 0;
  const coversUnitEnd = Math.max(...ranges.map(({ end }) => end ?? -1)) === duration;
  const contiguous = ranges.every((range, index) => index === 0 || range.start === ranges[index - 1].end);
  if (!validRanges || !firstStartsAtZero || !coversUnitEnd || !contiguous) {
    issue(
      issues,
      taskId,
      "video_unit_timing_not_local",
      `${path2}.ACTION_TIMING`,
      `\u52A8\u4F5C\u65F6\u95F4\u8F74\u5FC5\u987B\u6309\u5F53\u524D ${duration} \u79D2\u751F\u6210\u5355\u5143\u91CD\u65B0\u5F52\u96F6\u5E76\u8986\u76D6 0\u2014${duration} \u79D2\uFF1B\u4E0D\u5F97\u4F7F\u7528\u6574\u573A\u6216\u4E0A\u4E00\u5355\u5143\u7684\u5168\u5C40\u65F6\u7801`
    );
    return false;
  }
  if (sourceDurations) {
    let covered = 0;
    for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
      if (range.start > covered) {
        issue(issues, taskId, "video_unit_timing_gap", `${path2}.ACTION_TIMING`, "\u5408\u5E76\u540E\u7684\u672C\u5730\u52A8\u4F5C\u65F6\u95F4\u8F74\u5B58\u5728\u7A7A\u7F3A\uFF1B\u5B8C\u6574\u4FDD\u7559\u6BCF\u4E00\u6BB5\u52A8\u4F5C\u4E0E\u53CD\u5E94\uFF0C\u4E0D\u7528\u7A7A\u767D\u586B\u65F6\u957F");
        return false;
      }
      covered = Math.max(covered, range.end);
    }
    let boundary = 0;
    for (const part of sourceDurations.slice(0, -1)) {
      boundary += part;
      if (!ranges.some((range) => range.start === boundary || range.end === boundary)) {
        issue(issues, taskId, "video_unit_timing_boundary", `${path2}.ACTION_TIMING`, `\u5408\u5E76\u540E\u7684 ${boundary} \u79D2\u6280\u672F\u6BB5\u8FB9\u754C\u6CA1\u6709\u4F53\u73B0\u5728\u672C\u5730\u8868\u6F14\u65F6\u95F4\u8F74\uFF1B\u9010\u6BB5\u91CD\u7B97\u65F6\u7801\uFF0C\u6280\u672F\u6BB5\u8FB9\u754C\u4E0D\u81EA\u52A8\u5207\u955C`);
        return false;
      }
    }
  }
  return true;
}
function referenceTags(prompt) {
  return [...prompt.matchAll(new RegExp(REFERENCE_TAG.source, "gu"))].map((match) => ({
    tag: match[0],
    index: match.index
  }));
}
function referenceDescriptionIssue(_asset, description, _current = true) {
  const source = description.trim();
  return !source || /\[|\]|待定|占位|同上/u.test(source) ? "\u53C2\u8003\u8BF4\u660E\u987B\u586B\u5199\u5F53\u524D\u7D20\u6750\u7684\u5177\u4F53\u4E8B\u5B9E" : null;
}
function validVoiceReferenceTagIndexes(prompt, sws, audibleSpeakers, issues, taskId, path2) {
  const audioHeading = sws?.sound.heading ?? VIDEO_PROMPT_SECTION_HEADINGS[11];
  const nextHeading = sws ? sws.sections[sws.sections.indexOf(sws.sound) + 1]?.heading : VIDEO_PROMPT_SECTION_HEADINGS[12];
  const headingStart = prompt.indexOf(audioHeading);
  const contentStart = headingStart < 0 ? -1 : headingStart + audioHeading.length;
  const contentEnd = contentStart < 0 ? -1 : nextHeading ? prompt.indexOf(nextHeading, contentStart) : prompt.length;
  const indexes = /* @__PURE__ */ new Set();
  const names = [];
  if (contentStart >= 0 && contentEnd >= 0) {
    const content = prompt.slice(contentStart, contentEnd);
    const linePattern = /^\s*(.+?)\s*音色参考\s*[：:]\s*(@[\p{L}\p{N}（）()](?:[\p{L}\p{N}_\\/（）()-]|\.(?=[\p{L}\p{N}_\\/（）()-]))*)\s*$/gmu;
    let match;
    while ((match = linePattern.exec(content)) !== null) {
      const name = match[1].trim();
      const tag = match[2];
      if (tag !== `@${name}`) {
        issue(issues, taskId, "video_unit_voice_reference_format", `${path2}.AUDIO`, "\u97F3\u8272\u53C2\u8003\u5FC5\u987B\u4F7F\u7528\u201C\u89D2\u8272\u540D\u97F3\u8272\u53C2\u8003\uFF1A@\u540C\u540D\u97F3\u9891\u8282\u70B9\u201D\u683C\u5F0F");
        continue;
      }
      names.push(name);
      indexes.add(contentStart + match.index + match[0].indexOf(tag));
    }
  }
  if (!sws) {
    for (const audibleSpeaker of audibleSpeakers) {
      const count = names.filter((name) => name === audibleSpeaker).length;
      if (count !== 1) {
        issue(issues, taskId, "video_unit_voice_reference_missing", `${path2}.AUDIO`, `\u6709\u5BF9\u767D\u65F6\u5FC5\u987B\u4E14\u53EA\u80FD\u5199\u4E00\u884C\u201C${audibleSpeaker}\u97F3\u8272\u53C2\u8003\uFF1A@${audibleSpeaker}\u201D`);
      }
    }
  }
  if (audibleSpeakers.length === 0 && names.length > 0) {
    issue(issues, taskId, "video_unit_voice_reference_unexpected", `${path2}.AUDIO`, "\u672C\u5355\u5143\u65E0\u4EBA\u8BF4\u8BDD\uFF0C\u4E0D\u5E94\u6DFB\u52A0\u97F3\u8272\u53C2\u8003");
  } else if (names.some((name) => !audibleSpeakers.includes(name))) {
    issue(
      issues,
      taskId,
      sws ? "video_unit_voice_reference_format" : "video_unit_voice_reference_unexpected",
      `${path2}.AUDIO`,
      sws ? "\u97F3\u8272\u53C2\u8003\u5FC5\u987B\u4E0E\u672C\u5355\u5143\u8BF4\u8BDD\u4EBA\u540C\u540D" : "\u53EA\u4E3A\u672C\u5355\u5143\u5B9E\u9645\u8BF4\u8BDD\u7684\u4EBA\u7269\u6DFB\u52A0\u97F3\u8272\u53C2\u8003"
    );
  }
  return indexes;
}
function validateReferenceTags(prompt, shotIds, referenceAssets, audibleSpeakers, issues, taskId, path2, unitId) {
  if (referenceAssets?.some((asset) => !Array.isArray(asset.shot_ids))) {
    issue(issues, taskId, "video_reference_manifest", `${path2}.ACTIVE_REFERENCES`, "\u8D44\u4EA7\u6E05\u5355\u7F3A\u5C11\u955C\u5934\u5173\u8054\uFF0C\u987B\u8865\u9F50shot_ids");
    return false;
  }
  const unitScope = unitId ? `unit_id=${unitId}\uFF1B\u955C\u5934 ${shotIds.join("\u3001") || "\uFF08\u7A7A\uFF09"}` : `\u955C\u5934 ${shotIds.join("\u3001") || "\uFF08\u7A7A\uFF09"}`;
  const sws = parseSwsPromptLayout(prompt);
  const headings = VIDEO_PROMPT_SECTION_HEADINGS;
  if (!sws && !prompt.startsWith(headings[0])) return false;
  const activeHeading = sws?.references.heading ?? headings[1];
  const nextHeading = sws ? sws.sections[sws.sections.indexOf(sws.references) + 1]?.heading : headings[2];
  if (!nextHeading) return false;
  const start = prompt.indexOf(activeHeading);
  const end = prompt.indexOf(nextHeading, start + activeHeading.length);
  if (start < 0 || end < 0) return false;
  const activeStart = start + activeHeading.length;
  const activeSection = prompt.slice(activeStart, end).trim();
  const all = referenceTags(prompt);
  const voiceTagIndexes = validVoiceReferenceTagIndexes(prompt, sws, audibleSpeakers, issues, taskId, path2);
  const firstFrameStart = sws?.template ? sws.timing[0]?.start : void 0;
  const firstFrameEnd = sws?.template ? sws.timing[0]?.end : void 0;
  const assetReferences = all.filter((item) => !voiceTagIndexes.has(item.index) && !(item.tag === "@\u9996\u5E27\u56FE\u7247" && firstFrameStart !== void 0 && firstFrameEnd !== void 0 && item.index >= firstFrameStart && item.index < firstFrameEnd));
  let valid = true;
  if (issues.some((item) => item.taskId === taskId && item.path === `${path2}.AUDIO`)) valid = false;
  const outside = [...new Set(assetReferences.filter((item) => item.index < activeStart || item.index >= end).map((item) => item.tag))];
  if (outside.length > 0) {
    issue(issues, taskId, "video_unit_reference_outside_active", `${path2}.ACTIVE_REFERENCES`, `@\u6807\u7B7E\u53EA\u80FD\u5728\u6709\u6548\u53C2\u8003\u4E2D\u51FA\u73B0\uFF1B\u8D8A\u754C\u6807\u7B7E\uFF1A${outside.join("\u3001")}`);
    valid = false;
  }
  const counts = /* @__PURE__ */ new Map();
  for (const item of assetReferences) counts.set(item.tag, (counts.get(item.tag) || 0) + 1);
  const duplicated = [...counts].filter(([, count]) => count > 1).map(([tag]) => tag);
  if (duplicated.length > 0) {
    issue(issues, taskId, "video_unit_reference_duplicate", `${path2}.ACTIVE_REFERENCES`, `\u6BCF\u4E2A @\u6807\u7B7E\u6574\u6761\u63D0\u793A\u8BCD\u53EA\u80FD\u51FA\u73B0\u4E00\u6B21\uFF1B\u91CD\u590D\uFF1A${duplicated.join("\u3001")}`);
    valid = false;
  }
  const referenceLines = activeSection.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  for (const line of referenceLines) {
    const lineTags = referenceTags(line).map((item) => item.tag);
    const assetLine = lineTags.length === 1 && /^-\s*@[^：:]+[：:]\s*\S/u.test(line);
    const textLine = lineTags.length === 0 && /^-\s*[^：:]+（文字设定）[：:]\s*\S/u.test(line);
    if (!assetLine && !textLine) {
      issue(issues, taskId, "video_unit_reference_line_format", `${path2}.ACTIVE_REFERENCES`, "\u53C2\u8003\u9010\u884C\u586B\u5199\u201C- @\u771F\u5B9E\u8D44\u4EA7\u540D\uFF1A\u5177\u4F53\u63CF\u8FF0\u201D\uFF1B\u672A\u7ED1\u5B9A\u7D20\u6750\u4F7F\u7528\u201C\u7C7B\u522B\uFF08\u6587\u5B57\u8BBE\u5B9A\uFF09\u201D");
      valid = false;
    }
  }
  if (referenceAssets && referenceAssets.length > 0) {
    const allowed = new Set(referenceAssets.map((asset) => asset.reference_tag));
    const unknown = [...counts.keys()].filter((tag) => !allowed.has(tag));
    if (unknown.length > 0) {
      issue(issues, taskId, "video_unit_reference_unknown", `${path2}.ACTIVE_REFERENCES`, `\u4F7F\u7528\u4E86\u5F53\u524D\u9879\u76EE\u8D44\u4EA7\u6E05\u5355\u4E2D\u4E0D\u5B58\u5728\u7684\u6807\u7B7E\uFF1A${unknown.join("\u3001")}`);
      valid = false;
    }
    const expected = referenceAssets.filter((asset) => Array.isArray(asset.shot_ids) && asset.shot_ids.some((shotId) => shotIds.includes(shotId))).map((asset) => asset.reference_tag);
    const expectedSet = new Set(expected);
    if (sws?.template && !referenceAssets.some((asset) => asset.asset_type === "scene" && counts.has(asset.reference_tag))) {
      issue(issues, taskId, "video_unit_scene_reference_missing", `${path2}.ACTIVE_REFERENCES`, "\u5F53\u524D\u6709\u6548\u53C2\u8003\u7D20\u6750\u5FC5\u987B\u5305\u542B\u672C\u6BB5\u573A\u666F\u8D44\u4EA7\u5F15\u7528");
      valid = false;
    }
    const inactive = [...counts.keys()].filter((tag) => allowed.has(tag) && !expectedSet.has(tag));
    if (inactive.length > 0) {
      issue(issues, taskId, "video_unit_reference_inactive", `${path2}.ACTIVE_REFERENCES`, `${unitScope}\uFF1A\u6807\u7B7E\u5C5E\u4E8E\u672C\u9879\u76EE\u4F46\u672A\u89C4\u5212\u7528\u4E8E\u5F53\u524D\u955C\u5934\uFF1A${inactive.join("\u3001")}\u3002\u8BF7\u53EA\u4FEE\u6B63\u8BE5\u5355\u5143\uFF08\u5220\u9664\u6216\u66FF\u6362\u4E3A\u5F53\u524D\u955C\u5934\u5DF2\u89C4\u5212\u8D44\u4EA7\uFF09`);
      valid = false;
    }
    const missing = expected.filter((tag) => !counts.has(tag));
    if (missing.length > 0) {
      issue(issues, taskId, "video_unit_asset_reference_missing", `${path2}.ACTIVE_REFERENCES`, `${unitScope}\uFF1A\u5F53\u524D\u955C\u5934\u4F7F\u7528\u7684\u5DF2\u89C4\u5212\u8D44\u4EA7\u7F3A\u5C11 @\u6807\u7B7E\uFF1A${missing.join("\u3001")}\u3002\u8BF7\u53EA\u5728\u8BE5\u5355\u5143\u53C2\u8003\u5F15\u7528\u4E2D\u8865\u5168`);
      valid = false;
    }
    const unnamed = [...counts.keys()].filter((tag) => {
      const asset = referenceAssets.find((candidate) => candidate.reference_tag === tag);
      return asset && tag !== `@${asset.name}`;
    });
    if (unnamed.length > 0) {
      issue(
        issues,
        taskId,
        "video_unit_reference_name_mismatch",
        `${path2}.ACTIVE_REFERENCES`,
        `@ \u540E\u5FC5\u987B\u4F7F\u7528\u753B\u5E03\u8D44\u4EA7\u540D\u79F0\uFF0C\u4E0D\u5F97\u66B4\u9732\u5185\u90E8\u673A\u5668\u952E\uFF1A${unnamed.join("\u3001")}`
      );
      valid = false;
    }
  }
  for (const tag of counts.keys()) {
    const line = referenceLines.find((candidate) => referenceTags(candidate).some((item) => item.tag === tag));
    const description = sws ? line?.split(/说明\s*[：:]/u, 2)[1] ?? line?.slice(line.indexOf(tag) + tag.length).replace(/^\s*[：:]\s*/u, "") ?? "" : line?.split(/[：:]/u, 2)[1]?.trim() ?? line?.replace(new RegExp(`^${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[\uFF1A:]\\s*`, "u"), "") ?? "";
    const asset = referenceAssets?.find((candidate) => candidate.reference_tag === tag);
    const message = referenceDescriptionIssue(asset, description, Boolean(sws));
    if (message) {
      issue(issues, taskId, "video_unit_reference_description", `${path2}.ACTIVE_REFERENCES.${tag}`, message);
      valid = false;
    }
  }
  return valid;
}
function parseShots(value, issues, taskId) {
  if (!Array.isArray(value) || value.length === 0) {
    issue(issues, taskId, "video_shots", "finalTask.result.shots", "\u89C6\u9891\u6700\u7EC8\u5305\u5FC5\u987B\u5305\u542B\u975E\u7A7A\u539F\u5B50\u955C\u5934\u8868");
    return null;
  }
  const shots = [];
  const ids = /* @__PURE__ */ new Set();
  value.forEach((item, index) => {
    const path2 = `finalTask.result.shots[${index}]`;
    if (!isRecord(item) || !(hasExactKeys(item, SHOT_KEYS) || hasExactKeys(item, [...SHOT_KEYS, "audible_speakers"].sort()))) {
      issue(issues, taskId, "video_shot_keys", path2, "\u6BCF\u4E2A shot \u53EA\u80FD\u5305\u542B shot_id\u3001duration_seconds\u3001audible_speaker");
      return;
    }
    const shotId = typeof item.shot_id === "string" ? item.shot_id.trim() : "";
    const duration = crewDurationSeconds(item.duration_seconds);
    const speaker = typeof item.audible_speaker === "string" ? item.audible_speaker.trim() : "";
    if (!shotId || ids.has(shotId)) {
      issue(issues, taskId, "video_shot_id", `${path2}.shot_id`, "shot_id \u5FC5\u987B\u975E\u7A7A\u4E14\u552F\u4E00");
      return;
    }
    if (duration === null || !Number.isSafeInteger(duration) || duration <= 0) {
      issue(issues, taskId, "video_shot_duration", `${path2}.duration_seconds`, "\u6BCF\u4E2A\u539F\u5B50\u955C\u5934\u5FC5\u987B\u4E3A\u6B63\u6574\u6570\u79D2\uFF1B\u76EE\u6807\u65F6\u957F\u4E0D\u622A\u65AD\u5267\u60C5");
      return;
    }
    if (typeof item.audible_speaker !== "string") {
      issue(issues, taskId, "video_shot_speaker", `${path2}.audible_speaker`, "audible_speaker \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\uFF1B\u65E0\u5BF9\u767D\u4E3A\u7A7A\u5B57\u7B26\u4E32");
      return;
    }
    if (item.audible_speakers !== void 0 && (!Array.isArray(item.audible_speakers) || item.audible_speakers.some((s) => typeof s !== "string" || !s.trim()) || new Set(item.audible_speakers).size !== item.audible_speakers.length || speaker !== (item.audible_speakers[0] || ""))) {
      issue(issues, taskId, "video_shot_speaker", path2, "\u58F0\u97F3\u5217\u8868\u987B\u6309\u9996\u6B21\u53D1\u58F0\u987A\u5E8F\u5217\u51FA\uFF0C\u4E3B\u8BF4\u8BDD\u4EBA\u7B49\u4E8E\u9996\u9879\uFF1B\u65E0\u4EBA\u58F0\u4E24\u8005\u5747\u7A7A");
      return;
    }
    ids.add(shotId);
    shots.push({
      shot_id: shotId,
      duration_seconds: duration,
      audible_speaker: speaker,
      ...Array.isArray(item.audible_speakers) ? { audible_speakers: item.audible_speakers } : {}
    });
  });
  return shots.length === value.length ? shots : null;
}
function parseStagingAssets(value, issues, taskId) {
  if (value === void 0) return [];
  if (!Array.isArray(value)) {
    issue(issues, taskId, "video_staging_assets", "finalTask.result.staging_assets", "staging_assets \u5FC5\u987B\u662F\u6570\u7EC4");
    return null;
  }
  const assets = [];
  const ids = /* @__PURE__ */ new Set();
  const tags = /* @__PURE__ */ new Set();
  value.forEach((item, index) => {
    const path2 = `finalTask.result.staging_assets[${index}]`;
    if (!isRecord(item)) {
      issue(issues, taskId, "video_staging_asset", path2, "\u5BFC\u6F14\u8C03\u5EA6\u8D44\u4EA7\u5FC5\u987B\u662F\u5BF9\u8C61");
      return;
    }
    const allowed = /* @__PURE__ */ new Set(["assetId", "referenceTag", "sourceReferenceTags", "title", "prompt", "params"]);
    if (Object.keys(item).some((key2) => !allowed.has(key2))) {
      issue(issues, taskId, "video_staging_asset_keys", path2, "\u5BFC\u6F14\u8C03\u5EA6\u8D44\u4EA7\u5305\u542B\u672A\u77E5\u5B57\u6BB5");
      return;
    }
    const assetId = typeof item.assetId === "string" ? item.assetId.trim() : "";
    const referenceTag = typeof item.referenceTag === "string" ? item.referenceTag.trim() : "";
    const sourceReferenceTags = Array.isArray(item.sourceReferenceTags) && item.sourceReferenceTags.every((tag) => typeof tag === "string" && isAssetReferenceTag(tag.trim())) ? [...new Set(item.sourceReferenceTags.map((tag) => String(tag).trim()))] : [];
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
    if (!assetId || ids.has(assetId) || !isAssetReferenceTag(referenceTag) || referenceTag !== `@${title}` || tags.has(referenceTag) || sourceReferenceTags.length === 0 || sourceReferenceTags.includes(referenceTag) || !title || !prompt || item.params !== void 0 && !isRecord(item.params)) {
      issue(issues, taskId, "video_staging_asset", path2, "\u8C03\u5EA6\u8D44\u4EA7\u987B\u6709\u552F\u4E00 assetId\u3001referenceTag \u5FC5\u987B\u7B49\u4E8E @title\uFF0C\u5E76\u542B\u975E\u7A7A\u6765\u6E90\u6807\u7B7E\u4E0E prompt");
      return;
    }
    ids.add(assetId);
    tags.add(referenceTag);
    assets.push({
      assetId,
      referenceTag,
      sourceReferenceTags,
      title,
      prompt,
      ...isRecord(item.params) ? { params: item.params } : {}
    });
  });
  return assets.length === value.length ? assets : null;
}
function parseUnits(value, shots, variant, issues, taskId, referenceAssets, deliveryFirst = false) {
  if (!Array.isArray(value) || value.length === 0) {
    issue(issues, taskId, "video_units", `finalTask.result.variants.${variant}`, `${variant} \u7248\u672C\u5FC5\u987B\u5305\u542B\u751F\u6210\u5355\u5143`);
    return null;
  }
  const shotById = new Map(shots.map((shot) => [shot.shot_id, shot]));
  const units = [];
  const unitIds = /* @__PURE__ */ new Set();
  value.forEach((item, index) => {
    const path2 = `finalTask.result.variants.${variant}[${index}]`;
    if (!isRecord(item) || !(hasExactKeys(item, UNIT_KEYS) || hasExactKeys(item, ["audible_speakers", "duration_seconds", "prompt", "shot_ids", "unit_id"]))) {
      issue(issues, taskId, "video_unit_keys", path2, "unit \u53EA\u586B\u5199\u8EAB\u4EFD\u3001\u955C\u5934\u3001\u65F6\u957F\u3001\u8BF4\u8BDD\u4EBA\u548C\u5F53\u524D\u6A21\u677F\u6B63\u6587");
      return;
    }
    const unitId = typeof item.unit_id === "string" ? item.unit_id.trim() : "";
    const shotIds = Array.isArray(item.shot_ids) && item.shot_ids.every((id) => typeof id === "string") ? item.shot_ids.map((id) => id.trim()) : [];
    let prompt = typeof item.prompt === "string" ? normalizePromptLayout(item.prompt) : "";
    const suppliedSpeakers = unitSpeakers(item);
    const groupShots = shotIds.map((id) => shotById.get(id)).filter((shot) => Boolean(shot));
    const duration = groupShots.reduce((sum, shot) => sum + shot.duration_seconds, 0);
    const speakers = [...new Set(groupShots.flatMap((shot) => shot.audible_speakers ?? [shot.audible_speaker.trim()]).filter(Boolean))];
    if (!unitId || unitIds.has(unitId) || shotIds.length === 0 || groupShots.length !== shotIds.length) {
      issue(issues, taskId, "video_unit_identity", path2, "unit_id \u5FC5\u987B\u975E\u7A7A\uFF0Cshot_ids \u5FC5\u987B\u5168\u90E8\u5F15\u7528\u771F\u5B9E\u955C\u5934");
      return;
    }
    unitIds.add(unitId);
    const suppliedDuration = crewDurationSeconds(item.duration_seconds);
    if (suppliedDuration === null || !Number.isSafeInteger(suppliedDuration) || suppliedDuration !== duration || duration <= 0) {
      issue(issues, taskId, "video_unit_duration", `${path2}.duration_seconds`, "\u5355\u5143\u65F6\u957F\u987B\u4E3A\u6B63\u6574\u6570\u79D2\u5E76\u7B49\u4E8E\u955C\u5934\u4E4B\u548C\uFF0C\u5B8C\u6574\u4FDD\u7559\u5267\u60C5");
      return;
    }
    if (!suppliedSpeakers || JSON.stringify(suppliedSpeakers) !== JSON.stringify(speakers)) {
      issue(issues, taskId, "video_unit_speaker", `${path2}.audible_speakers`, "\u987B\u6309\u9996\u6B21\u53D1\u58F0\u987A\u5E8F\u5217\u5168\u6240\u542B\u955C\u5934\u7684\u8BF4\u8BDD\u4EBA");
      return;
    }
    const hasContent = prompt.split(/\r?\n/).some((line) => line.trim() && !VIDEO_PROMPT_SECTION_HEADINGS.includes(line.trim()));
    if (!hasContent || !HAN_CHARACTER.test(prompt) || !promptStructureValid(prompt)) {
      const diagnosis = diagnoseSwsPromptLayout(prompt);
      issue(issues, taskId, diagnosis?.code ?? "video_unit_prompt_layout", `${path2}.prompt`, diagnosis?.message ?? "\u987B\u586B\u5199\u5B8C\u6574\u5F53\u524D\u6A21\u677F\u6B63\u6587");
      return;
    }
    if (!swsSoundValid(parseSwsPromptLayout(prompt))) {
      issue(issues, taskId, "video_unit_sound", `${path2}.prompt.AUDIO`, "\u58F0\u97F3\u680F\u987B\u5B8C\u6574\uFF1A\u65B0\u7248\u660E\u786E\u914D\u4E50\u9009\u62E9\u4E0E\u73AF\u5883\u58F0\uFF0C\u65E7\u7248\u4FDD\u7559\u539F\u6709\u56FA\u5B9A\u58F0\u97F3\u8981\u6C42");
      return;
    }
    const unitIssues = [];
    validateUnitIsolation(prompt, duration, unitIssues, taskId, `${path2}.prompt`, groupShots.map((shot) => shot.duration_seconds));
    validateReferenceTags(prompt, shotIds, referenceAssets, speakers, unitIssues, taskId, `${path2}.prompt`, unitId);
    const errors = deliveryIssues(unitIssues, deliveryFirst);
    issues.push(...unitIssues);
    if (errors.length) return;
    units.push({
      unit_id: unitId,
      shot_ids: shotIds,
      duration_seconds: duration,
      ...Array.isArray(item.audible_speakers) ? { audible_speakers: speakers } : { audible_speaker: speakers[0] || "" },
      prompt
    });
  });
  if (units.length !== value.length) return null;
  const actualShotIds = units.flatMap((unit) => unit.shot_ids);
  const expectedShotIds = shots.map((shot) => shot.shot_id);
  if (JSON.stringify(actualShotIds) !== JSON.stringify(expectedShotIds)) {
    issue(issues, taskId, "video_unit_grouping", `finalTask.result.variants.${variant}`, `${variant} \u5FC5\u987B\u6309\u539F\u987A\u5E8F\u3001\u65E0\u9057\u6F0F\u65E0\u91CD\u590D\u8986\u76D6\u5168\u90E8\u955C\u5934\uFF1B\u5355\u5143\u4E0D\u5FC5\u586B\u6EE1\u65F6\u957F\u4E0A\u9650`);
    return null;
  }
  return units;
}
function parseFinalVideoPromptPackage(result, issues, taskId, referenceAssets, options) {
  const record5 = parseJsonObject(result);
  if (!record5) {
    issue(issues, taskId, "video_result_json", "finalTask.result", "\u89C6\u9891\u6700\u7EC8 result \u5FC5\u987B\u662F\u65E0 Markdown \u56F4\u680F\u7684 JSON \u5BF9\u8C61");
    return null;
  }
  const schema = record5.schema;
  if (schema !== "final-video-prompts/v3") {
    issue(issues, taskId, "video_result_schema", "finalTask.result", "\u53EA\u63A5\u53D7\u5F53\u524D final-video-prompts/v3 \u5355\u7248\u4EA4\u4ED8");
    return null;
  }
  if (TOP_LEVEL_KEYS.some((key2) => !Object.prototype.hasOwnProperty.call(record5, key2)) || Object.keys(record5).some((key2) => !TOP_LEVEL_ALLOWED_KEYS.has(key2))) {
    issue(issues, taskId, "video_result_schema", "finalTask.result", "\u5F53\u524D\u6700\u7EC8\u5305\u5B57\u6BB5\u4E0D\u7B26\u5408\u5951\u7EA6");
    return null;
  }
  if (typeof record5.script_title !== "string" || typeof record5.first_actor !== "string") {
    issue(issues, taskId, "video_result_identity", "finalTask.result", "script_title \u4E0E first_actor \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
    return null;
  }
  const shots = parseShots(record5.shots, issues, taskId);
  const selected = selectedPromptVariant(record5);
  if (!shots || !selected) {
    if (!selected) issue(issues, taskId, "video_variants", "finalTask.result.variants", "variants \u987B\u4EC5\u5305\u542B\u4E00\u4E2A\u6B63\u6574\u6570\u79D2\u7248\u672C\uFF0C\u4E14\u4E0E\u6240\u9009\u76EE\u6807\u65F6\u957F\u4E00\u81F4");
    return null;
  }
  const units = parseUnits(record5.variants[selected.key], shots, selected.key, issues, taskId, referenceAssets, options?.deliveryFirst === true);
  const stagingAssets = parseStagingAssets(record5.staging_assets, issues, taskId);
  if (!units || !stagingAssets) return null;
  if (record5.delivery_warnings !== void 0 && (!Array.isArray(record5.delivery_warnings) || record5.delivery_warnings.some((value) => typeof value !== "string"))) {
    issue(issues, taskId, "video_result_schema", "finalTask.result.delivery_warnings", "\u4EA4\u4ED8\u63D0\u9192\u987B\u4E3A\u6587\u672C\u6570\u7EC4");
    return null;
  }
  const advisoryWarnings = options?.deliveryFirst ? issues.filter((entry) => entry.severity === "warning").map((entry) => entry.message) : [];
  const durationWarnings = units.filter((unit) => unit.duration_seconds !== selected.targetDurationSeconds).map((unit) => {
    const message = `\u5355\u5143 ${unit.unit_id} \u5B9E\u9645 ${unit.duration_seconds} \u79D2\uFF0C\u76EE\u6807 ${selected.targetDurationSeconds} \u79D2\uFF1B\u5DF2\u4FDD\u7559\u5B8C\u6574\u5267\u60C5\uFF0C\u8BF7\u590D\u6838\u751F\u6210\u53C2\u6570\u3002`;
    issues.push({
      severity: "warning",
      code: "video_unit_target_duration",
      taskId,
      path: `finalTask.result.variants.${selected.key}.${unit.unit_id}.duration_seconds`,
      message
    });
    return message;
  });
  const promptTags = new Set(units.flatMap((unit) => referenceTags(unit.prompt).map((item) => item.tag)));
  const referencesByTag = new Map((referenceAssets ?? []).map((asset) => [asset.reference_tag, asset]));
  for (const asset of stagingAssets) {
    if (!promptTags.has(asset.referenceTag)) {
      issue(issues, taskId, "video_staging_reference_missing", "finalTask.result.staging_assets", `\u8C03\u5EA6\u8D44\u4EA7 ${asset.referenceTag} \u672A\u88AB\u4EFB\u4F55\u751F\u6210\u5355\u5143\u5F15\u7528`);
      return null;
    }
    if (referenceAssets && referenceAssets.length > 0) {
      const manifestAsset = referencesByTag.get(asset.referenceTag);
      const invalidSources = asset.sourceReferenceTags.filter((tag) => !referencesByTag.has(tag));
      if (!manifestAsset || manifestAsset.asset_type !== "staging" || manifestAsset.asset_id !== asset.assetId || invalidSources.length > 0) {
        issue(issues, taskId, "video_staging_manifest", "finalTask.result.staging_assets", `\u8C03\u5EA6\u8D44\u4EA7 ${asset.referenceTag} \u5FC5\u987B\u9010\u9879\u5339\u914D\u8D44\u4EA7\u6E05\u5355\uFF0C\u4E14\u6240\u6709\u6765\u6E90\u6807\u7B7E\u5FC5\u987B\u5B58\u5728`);
        return null;
      }
    }
  }
  return {
    schema,
    script_title: record5.script_title.trim(),
    first_actor: record5.first_actor.trim(),
    target_duration_seconds: selected.targetDurationSeconds,
    shots,
    variants: { [selected.key]: units },
    staging_assets: stagingAssets,
    ...durationWarnings.length || advisoryWarnings.length || Array.isArray(record5.delivery_warnings) ? {
      delivery_warnings: [.../* @__PURE__ */ new Set([...record5.delivery_warnings ?? [], ...durationWarnings, ...advisoryWarnings])]
    } : {}
  };
}
function validateVideoPromptUnit(input) {
  const taskId = input.taskId || "save-unit";
  const schema = input.schema || "final-video-prompts/v3";
  const path2 = "unit.prompt";
  const issues = [];
  const prompt = typeof input.prompt === "string" ? normalizePromptLayout(input.prompt) : "";
  const speakers = [...input.audibleSpeakers || []].map((item) => item.trim()).filter(Boolean);
  if (schema !== "final-video-prompts/v3") {
    issue(issues, taskId, "video_result_schema", path2, "\u53EA\u63A5\u53D7\u5F53\u524Dfinal-video-prompts/v3");
    return issues;
  }
  const diagnosis = diagnoseSwsPromptLayout(prompt);
  if (diagnosis) {
    issues.push({ code: diagnosis.code, path: path2, message: diagnosis.message, taskId });
    return issues;
  }
  if (!swsSoundValid(parseSwsPromptLayout(prompt))) {
    issue(issues, taskId, "video_unit_sound", path2, "\u58F0\u97F3\u680F\u987B\u5B8C\u6574\uFF1A\u65B0\u7248\u660E\u786E\u914D\u4E50\u9009\u62E9\u4E0E\u73AF\u5883\u58F0\uFF0C\u65E7\u7248\u4FDD\u7559\u539F\u6709\u56FA\u5B9A\u58F0\u97F3\u8981\u6C42");
    return issues;
  }
  const isolation = [];
  validateUnitIsolation(prompt, input.durationSeconds, isolation, taskId, path2);
  if (!Number.isSafeInteger(input.durationSeconds) || input.durationSeconds <= 0) {
    issue(issues, taskId, "video_unit_duration", "unit.duration_seconds", "\u751F\u6210\u5355\u5143\u5B9E\u9645\u65F6\u957F\u987B\u4E3A\u6B63\u6574\u6570\u79D2");
  }
  if (input.targetDurationSeconds !== void 0) {
    const target = promptTargetDurationSeconds(input.targetDurationSeconds);
    if (target === null) issue(issues, taskId, "video_target_duration", "unit.target_duration_seconds", "\u76EE\u6807\u65F6\u957F\u987B\u4E3A\u6B63\u6574\u6570\u79D2");
    else if (target !== input.durationSeconds) issues.push({
      severity: "warning",
      code: "video_unit_target_duration",
      path: "unit.duration_seconds",
      taskId,
      message: sourceText("actualDurationSecondsTargetSecondsPreserveTheComplete", { value1: input.durationSeconds, value2: target })
    });
  }
  issues.push(...isolation);
  const references = [];
  validateReferenceTags(prompt, input.shotIds, input.referenceAssets, speakers, references, taskId, path2, input.unitId);
  issues.push(...references);
  return issues;
}

// electron/kanban/crewFinalValidation.ts
var FINAL_RESULT_KEYS = ["first_actor", "prompt", "schema", "script_title"];
var HAN_CHARACTER2 = new RegExp("\\p{Script=Han}", "u");
function isRecord2(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function text(value) {
  return typeof value === "string" ? value.trim() : "";
}
function report(issues, code, path2, message, taskId) {
  issues.push({ code, path: path2, message, taskId });
}
function parseBareJsonObject(value) {
  if (typeof value !== "string") return null;
  const source = value.trim();
  if (!source.startsWith("{") || !source.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(source);
    return isRecord2(parsed) ? normalizeCrewDelivery(parsed) : null;
  } catch {
    return null;
  }
}
function decodeLooseJsonString(source) {
  let output = "";
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character !== "\\") {
      output += character;
      continue;
    }
    const escaped = source[index + 1];
    if (escaped === void 0) return null;
    index += 1;
    const simple = {
      '"': '"',
      "\\": "\\",
      "/": "/",
      b: "\b",
      f: "\f",
      n: "\n",
      r: "\r",
      t: "	"
    };
    if (escaped in simple) {
      output += simple[escaped];
      continue;
    }
    if (escaped !== "u") return null;
    const hex = source.slice(index + 1, index + 5);
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
    output += String.fromCharCode(Number.parseInt(hex, 16));
    index += 4;
  }
  return output;
}
function recoverFixedFinalPromptEnvelope(value) {
  if (typeof value !== "string") return null;
  const source = value.trim();
  const header = source.match(
    /^\{\s*"schema"\s*:\s*"final-prompt\/v1"\s*,\s*"script_title"\s*:\s*("(?:\\.|[^"\\])*")\s*,\s*"first_actor"\s*:\s*("(?:\\.|[^"\\])*")\s*,\s*"prompt"\s*:\s*"/s
  );
  const suffix = source.match(/"\s*\}\s*$/s);
  if (!header || !suffix || suffix.index === void 0 || suffix.index < header[0].length) return null;
  let scriptTitle;
  let firstActor;
  try {
    scriptTitle = JSON.parse(header[1]);
    firstActor = JSON.parse(header[2]);
  } catch {
    return null;
  }
  const prompt = decodeLooseJsonString(source.slice(header[0].length, suffix.index));
  if (prompt === null) return null;
  return { schema: "final-prompt/v1", script_title: scriptTitle, first_actor: firstActor, prompt };
}
function parseFinalPayload(result, issues, taskId, taskKind, referenceAssets, brief) {
  if (taskKind === "video_prompt") {
    const normalized = parseBareJsonObject(result);
    return parseFinalVideoPromptPackage(
      normalized ? JSON.stringify(normalized) : result,
      issues,
      taskId,
      referenceAssets,
      { deliveryFirst: brief?.delivery_policy === "delivery-first/v1", blockingPlan: brief?.blocking_plan }
    );
  }
  const record5 = parseBareJsonObject(result) ?? recoverFixedFinalPromptEnvelope(result);
  if (!record5) {
    report(issues, "final_result_json", "finalTask.result", "\u6700\u7EC8 result \u5FC5\u987B\u662F\u65E0 Markdown \u56F4\u680F\u7684 JSON \u5BF9\u8C61", taskId);
    return null;
  }
  const keys = Object.keys(record5).sort();
  const keysValid = keys.length === FINAL_RESULT_KEYS.length && keys.every((key2, index) => key2 === FINAL_RESULT_KEYS[index]);
  if (!keysValid) {
    report(
      issues,
      "final_result_keys",
      "finalTask.result",
      "final-prompt/v1 \u5FC5\u987B\u6070\u597D\u5305\u542B schema\u3001script_title\u3001first_actor\u3001prompt \u56DB\u4E2A\u952E",
      taskId
    );
  }
  if (record5.schema !== "final-prompt/v1") {
    report(issues, "final_result_schema", "finalTask.result.schema", "\u6700\u7EC8 schema \u5FC5\u987B\u662F final-prompt/v1", taskId);
  }
  const identityValid = typeof record5.script_title === "string" && typeof record5.first_actor === "string";
  if (!identityValid) {
    report(
      issues,
      "final_result_identity",
      "finalTask.result",
      "script_title \u4E0E first_actor \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\uFF08\u672A\u77E5\u65F6\u4E3A\u7A7A\u5B57\u7B26\u4E32\uFF09",
      taskId
    );
  }
  const promptValid = typeof record5.prompt === "string" && Boolean(record5.prompt.trim());
  const chineseValid = promptValid && HAN_CHARACTER2.test(record5.prompt);
  if (!promptValid) {
    report(issues, "final_prompt_empty", "finalTask.result.prompt", "\u6700\u7EC8 prompt \u4E0D\u5F97\u4E3A\u7A7A", taskId);
  } else if (!chineseValid) {
    report(issues, "final_prompt_not_chinese", "finalTask.result.prompt", "\u6700\u7EC8 prompt \u5FC5\u987B\u5305\u542B\u4E2D\u6587\u5185\u5BB9", taskId);
  }
  if (!keysValid || record5.schema !== "final-prompt/v1" || !identityValid || !promptValid || !chineseValid)
    return null;
  return record5;
}
function resolvedDecisionIds(metadata) {
  const resolutions = metadata.resolutions;
  const ids = /* @__PURE__ */ new Set();
  if (Array.isArray(resolutions)) {
    for (const item of resolutions) {
      if (!isRecord2(item)) continue;
      const id = text(item.decision_id);
      const resolution = text(item.resolution);
      if (id && resolution) ids.add(id);
    }
  } else if (isRecord2(resolutions)) {
    for (const [id, value] of Object.entries(resolutions)) {
      const resolution = typeof value === "string" ? value.trim() : isRecord2(value) ? text(value.resolution) : "";
      if (id.trim() && resolution) ids.add(id.trim());
    }
  }
  return ids;
}

// electron/kanban/crewArtReferenceManifest.ts
var record2 = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : null;
var text2 = (value) => typeof value === "string" ? value.trim() : "";
var owns = (value, key2) => Object.prototype.hasOwnProperty.call(value, key2);
function stringIds(value) {
  if (!Array.isArray(value) || !value.length || value.some((id) => typeof id !== "string" || !id.trim())) return null;
  const ids = value.map((id) => id.trim());
  return new Set(ids).size === ids.length ? ids : null;
}
function parsedResult(task) {
  try {
    return record2(JSON.parse(task.result ?? ""));
  } catch {
    return null;
  }
}
function projectId(task) {
  return text2(task.project_id) || text2(task.session_id).match(/^oxlyc:role:(.+?):[^:]+:(?:creation|generation):/)?.[1] || "";
}
function hasSameRoot(task, rootId, links) {
  const declared = task.parents ?? task.parent_ids;
  const linked = links.filter((link) => (link.child_id ?? link.childId) === task.id).map((link) => link.parent_id ?? link.parentId).filter((id) => !!id);
  const parents = [.../* @__PURE__ */ new Set([...declared ?? [], ...linked])];
  return parents.length === 1 && parents[0] === rootId;
}
function contextMapping(brief, cuts) {
  const contexts = /* @__PURE__ */ new Map();
  const ambiguous = /* @__PURE__ */ new Set();
  const template = record2(brief.prompt_template);
  for (const value of Array.isArray(template?.contexts) ? template.contexts : []) {
    const context = record2(value);
    const id = text2(context?.context_id);
    const ids = stringIds(context?.cut_ids);
    if (!id || !ids || ids.some((cut) => !cuts.has(cut))) continue;
    if (contexts.has(id)) ambiguous.add(id);
    contexts.set(id, ids);
  }
  for (const id of ambiguous) contexts.delete(id);
  return contexts;
}
function sourceCuts(node, group, cuts, contexts) {
  const source = (key2) => {
    const owner = owns(node, key2) ? node : group;
    return { present: owns(owner, key2), ids: stringIds(owner[key2]) };
  };
  const contextSource = source("source_context_ids");
  const cutSource = source("source_cut_ids");
  if (!contextSource.present && !cutSource.present) return null;
  if (contextSource.present && !contextSource.ids || cutSource.present && !cutSource.ids) return null;
  if (contextSource.ids?.some((id) => !contexts.has(id)) || cutSource.ids?.some((id) => !cuts.has(id))) return null;
  const contextCuts = contextSource.ids?.flatMap((id) => contexts.get(id) ?? []);
  if (contextCuts && cutSource.ids?.some((id) => !contextCuts.includes(id))) return null;
  const result = [...new Set(cutSource.ids ?? contextCuts ?? [])];
  return result.length ? result : null;
}
function sameIdentity(left, right) {
  return left.asset_id === right.asset_id && left.reference_tag === right.reference_tag && left.name === right.name && left.asset_type === right.asset_type;
}
function extendCrewArtReferenceManifest(original, input) {
  if (!original?.length) return original;
  const cuts = new Set(input.brief.cut_plan.map((cut) => cut.cut_id));
  const contexts = contextMapping(input.brief, cuts);
  const rootProject = projectId(input.rootTask) || text2(input.brief.project_id);
  const candidates = [];
  for (const task of input.tasks) {
    if (task.assignee !== "production-designer" || task.status !== "done" || !hasSameRoot(task, input.rootTask.id, input.links ?? [])) continue;
    const result = parsedResult(task);
    if (result?.schema !== "production-design-canvas/v1") continue;
    const declaredProjects = [projectId(task), text2(result.project_id)].filter(Boolean);
    if (new Set(declaredProjects).size > 1 || rootProject && declaredProjects.some((id) => id !== rootProject)) continue;
    if (owns(result, "root_task_id") && text2(result.root_task_id) !== input.rootTask.id || owns(result, "brief_id") && text2(result.brief_id) !== input.brief.brief_id) continue;
    for (const value of Array.isArray(result.asset_groups) ? result.asset_groups : []) {
      const group = record2(value);
      if (!group || !["character", "scene", "prop"].includes(text2(group.assetType))) continue;
      for (const raw of Array.isArray(group.nodes) ? group.nodes : []) {
        const node = record2(raw);
        if (!node) continue;
        const id = text2(node.assetId), name = text2(node.title), tag = text2(node.referenceTag);
        const type = text2(group.assetType);
        if (!id || !name || !isAssetReferenceTag(tag) || tag !== `@${name}` || owns(node, "assetType") && text2(node.assetType) !== type) continue;
        const shotIds = sourceCuts(node, group, cuts, contexts);
        if (!shotIds) continue;
        candidates.push({ asset_id: id, name, reference_tag: tag, asset_type: type, shot_ids: shotIds });
      }
    }
  }
  const byId = /* @__PURE__ */ new Map(), byTag = /* @__PURE__ */ new Map();
  for (const asset of [...original, ...candidates]) {
    byId.set(asset.asset_id, [...byId.get(asset.asset_id) ?? [], asset]);
    byTag.set(asset.reference_tag, [...byTag.get(asset.reference_tag) ?? [], asset]);
  }
  const accepted = candidates.filter((asset) => [...byId.get(asset.asset_id) ?? [], ...byTag.get(asset.reference_tag) ?? []].every((other) => sameIdentity(asset, other)));
  if (!accepted.length) return original;
  const merged = original.map((asset) => ({ ...asset, shot_ids: [...asset.shot_ids] }));
  for (const asset of accepted) {
    const existing = merged.find((value) => value.asset_id === asset.asset_id);
    if (existing) existing.shot_ids = [.../* @__PURE__ */ new Set([...existing.shot_ids, ...asset.shot_ids])];
    else merged.push({ ...asset, shot_ids: [...asset.shot_ids] });
  }
  return merged;
}

// electron/kanban/crewProfessionalLanguage.ts
var PROFESSIONAL_LANGUAGE_MARKER = /^\s*professional_language:\s*zh-CN\+en\s*$/m;
var PLACEHOLDER = /^(?:待定|待补充|略|tbd|todo)[。.!！]?$/i;
function record3(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function professionalHandoffIssues(body, role, result) {
  if (!PROFESSIONAL_LANGUAGE_MARKER.test(body || "") || result.status !== "complete") return [];
  const issues = [];
  function requireAnswer(path2, paired = true) {
    const value = path2.replace(/\[(\d+)\]/g, ".$1").split(".").reduce((current, key2) => record3(current)[key2] ?? (Array.isArray(current) ? current[Number(key2)] : void 0), result);
    if (typeof value !== "string" || !value.trim() || PLACEHOLDER.test(value.trim())) {
      issues.push({ path: path2, message: paired ? sourceText("provideSpecificProfessionalDetailNotEmptyOrPlaceholder") : sourceText("explainTheSourceAndRationaleOfTheAspect") });
    }
  }
  const cuts = Array.isArray(result.cuts) ? result.cuts : [];
  if (role === "cinematographer") {
    for (const path2 of ["camera.aspect_ratio", "camera.composition", "camera.movement", "optics.diagonal_fov", "focus_depth"]) requireAnswer(path2);
    requireAnswer("camera.aspect_ratio_basis", false);
    cuts.forEach((_, index) => {
      for (const field2 of ["camera.framing", "camera.movement", "movement_rationale"]) requireAnswer(`cuts[${index}].${field2}`);
    });
  } else if (role === "gaffer") {
    for (const path2 of ["motivation", "key_direction", "quality_contrast", "exposure", "color_temperature"]) requireAnswer(path2);
    cuts.forEach((_, index) => {
      for (const field2 of ["key_direction", "exposure"]) requireAnswer(`cuts[${index}].${field2}`);
    });
    const assessments = Array.isArray(result.dramatic_change_assessments) ? result.dramatic_change_assessments : [];
    assessments.forEach((_, index) => {
      for (const field2 of ["reason", "motivated_source", "visible_change"]) requireAnswer(`dramatic_change_assessments[${index}].${field2}`);
    });
  }
  return issues;
}

// electron/kanban/crewLightingProjection.ts
function lightingRequirementIds(brief, body) {
  const all = brief.director_shot_plan.flatMap((shot) => shot.must_see_requirements.map((r) => r.requirement_id));
  const explicit = body?.match(/^lighting_requirement_ids:\s*(\[[^\n]*\])\s*$/m);
  if (explicit) {
    let ids;
    try {
      ids = JSON.parse(explicit[1]);
    } catch {
      ids = explicit[1].slice(1, -1).split(",").map((id) => id.trim());
    }
    if (Array.isArray(ids) && ids.every((id) => typeof id === "string") && new Set(ids).size === ids.length && ids.every((id) => all.includes(id))) return ids;
    return ["__invalid_lighting_projection__"];
  }
  if (!body?.includes("department_projection: gaffer/v1")) return all;
  return all.filter((id) => new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "u").test(body));
}

// electron/kanban/crewHandoffValidation.ts
function isRecord3(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function text3(value) {
  return typeof value === "string" ? value.trim() : "";
}
function report2(issues, code, path2, message, taskId) {
  issues.push({ code, path: path2, message, taskId });
}
function parseMetadata(value) {
  if (isRecord3(value)) return value;
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return isRecord3(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function completionRuns(task) {
  if (task.runs?.length) return [...task.runs];
  return task.latest_run ? [task.latest_run] : [];
}
function completionEvidence(task, expectedProfile, issues) {
  const run = completionRuns(task).at(-1);
  if (!run) {
    report2(issues, "completion_run_missing", "task.runs", "\u4EFB\u52A1\u5FC5\u987B\u6709\u771F\u5B9E Hermes \u5B8C\u6210 run", task.id);
    return null;
  }
  if (text3(run.profile) !== expectedProfile) {
    report2(
      issues,
      "completion_profile",
      "task.runs[-1].profile",
      `\u5B8C\u6210 run.profile \u5FC5\u987B\u662F ${expectedProfile}`,
      task.id
    );
  }
  if (text3(run.status).toLowerCase() !== "done" || text3(run.outcome).toLowerCase() !== "completed") {
    report2(issues, "completion_outcome", "task.runs[-1]", "\u5B8C\u6210 run \u5FC5\u987B\u662F status=done\u3001outcome=completed", task.id);
  }
  const metadata = parseMetadata(run.metadata);
  if (!metadata) {
    report2(issues, "completion_metadata", "task.runs[-1].metadata", "\u5B8C\u6210 run \u5FC5\u987B\u5305\u542B\u7ED3\u6784\u5316 metadata", task.id);
    return null;
  }
  if (!text3(metadata.worker_session_id)) {
    report2(
      issues,
      "completion_worker_session",
      "task.runs[-1].metadata.worker_session_id",
      "\u5B8C\u6210 metadata \u5FC5\u987B\u542B Hermes \u53EF\u4FE1 worker_session_id",
      task.id
    );
  }
  if (expectedProfile === "oxlyc-program-assembly" && (metadata.assembly_engine !== "oxlyc-program-assembly/v1" || metadata.worker_session_id !== `program:${task.id}`)) {
    report2(
      issues,
      "program_assembly_evidence",
      "task.runs[-1].metadata",
      "\u7A0B\u5E8F\u6700\u7EC8\u5361\u7F3A\u5C11\u53EF\u4FE1\u7684\u7EC4\u88C5\u6765\u6E90\u6807\u8BB0",
      task.id
    );
  }
  return metadata;
}
function requireString(record5, key2, issues, taskId, nonEmpty = true, pathPrefix = "parent.result") {
  if (typeof record5[key2] !== "string" || nonEmpty && !text3(record5[key2])) {
    report2(
      issues,
      "handoff_professional_field",
      `${pathPrefix}.${key2}`,
      `${key2} \u5FC5\u987B\u662F${nonEmpty ? "\u975E\u7A7A" : ""}\u5B57\u7B26\u4E32`,
      taskId
    );
  }
}
function requireArray(record5, key2, issues, taskId, pathPrefix = "parent.result") {
  const value = record5[key2];
  if (!Array.isArray(value)) {
    report2(issues, "handoff_professional_field", `${pathPrefix}.${key2}`, `${key2} \u5FC5\u987B\u662F\u6570\u7EC4`, taskId);
    return [];
  }
  return value;
}
function requireRecord(record5, key2, issues, taskId, pathPrefix = "parent.result") {
  const value = record5[key2];
  if (!isRecord3(value)) {
    report2(issues, "handoff_professional_field", `${pathPrefix}.${key2}`, `${key2} \u5FC5\u987B\u662F\u5BF9\u8C61`, taskId);
    return {};
  }
  return value;
}
function requireRecordStrings(record5, fields, issues, taskId, pathPrefix) {
  for (const field2 of fields) requireString(record5, field2, issues, taskId, true, pathPrefix);
}
function durationMatches(left, right) {
  const leftSeconds = crewDurationSeconds(left);
  const rightSeconds = crewDurationSeconds(right);
  return leftSeconds !== null && rightSeconds !== null && Math.abs(leftSeconds - rightSeconds) < 1e-6;
}
function decisionIds(value, issues, taskId) {
  if (!Array.isArray(value)) {
    report2(
      issues,
      "handoff_decisions",
      "parent.result.director_decisions_needed",
      "director_decisions_needed \u5FC5\u987B\u662F\u6570\u7EC4",
      taskId
    );
    return [];
  }
  return value.flatMap((item, index) => {
    const id = typeof item === "string" ? item.trim() : isRecord3(item) ? text3(item.decision_id) : "";
    if (!id) {
      report2(
        issues,
        "handoff_decision_id",
        `parent.result.director_decisions_needed[${index}]`,
        "\u6BCF\u9879\u5BFC\u6F14\u88C1\u51B3\u5FC5\u987B\u6709\u7A33\u5B9A decision_id",
        taskId
      );
      return [];
    }
    return [id];
  });
}
function validateCamera(result, video, issues, taskId) {
  requireString(result, "shot_intent", issues, taskId, video);
  const optics = requireRecord(result, "optics", issues, taskId);
  const camera = requireRecord(result, "camera", issues, taskId);
  const still = requireRecord(result, "still_composition", issues, taskId);
  requireString(result, "focus_depth", issues, taskId, video);
  requireRecordStrings(
    optics,
    ["diagonal_fov", "camera_distance", "visible_outcome", "anti_drift"],
    issues,
    taskId,
    "parent.result.optics"
  );
  requireRecordStrings(
    camera,
    ["position", "height_angle_side", "framing", "movement"],
    issues,
    taskId,
    "parent.result.camera"
  );
  if (!video) {
    requireRecordStrings(
      still,
      ["viewpoint", "perspective", "subject_placement", "focus"],
      issues,
      taskId,
      "parent.result.still_composition"
    );
  }
}
function validateLighting(result, video, issues, taskId) {
  for (const field2 of ["motivation", "key_direction", "quality_contrast", "exposure", "color_temperature"]) {
    requireString(result, field2, issues, taskId, video);
  }
  requireArray(result, "practicals_and_shadows", issues, taskId);
  requireArray(result, "material_response", issues, taskId);
  const still = requireRecord(result, "still_lighting", issues, taskId);
  if (!video) {
    requireRecordStrings(
      still,
      ["source", "direction", "exposure_priority", "shadow_design"],
      issues,
      taskId,
      "parent.result.still_lighting"
    );
  }
  requireArray(result, "camera_interface_constraints", issues, taskId);
  const assessments = requireArray(result, "dramatic_change_assessments", issues, taskId);
  if (video && assessments.length === 0) {
    report2(
      issues,
      "handoff_lighting_dramatic_change_missing",
      "parent.result.dramatic_change_assessments",
      "\u89C6\u9891\u706F\u5149 handoff \u5FC5\u987B\u56DE\u7B54\u81F3\u5C11\u4E00\u4E2A\u620F\u773C\u5904\u662F\u5426\u91C7\u7528\u6709\u52A8\u673A\u7684\u53EF\u89C1\u5149\u7EBF\u53D8\u5316",
      taskId
    );
  }
  assessments.forEach((rawAssessment, index) => {
    const assessment = isRecord3(rawAssessment) ? rawAssessment : {};
    const prefix = `parent.result.dramatic_change_assessments[${index}]`;
    requireRecordStrings(
      assessment,
      ["lighting_beat_id", "time_range", "recommendation", "reason", "motivated_source", "visible_change"],
      issues,
      taskId,
      prefix
    );
    if (!(/* @__PURE__ */ new Set(["change", "hold"])).has(text3(assessment.recommendation))) {
      report2(
        issues,
        "handoff_lighting_dramatic_change_recommendation",
        `${prefix}.recommendation`,
        "\u620F\u773C\u5149\u53D8\u5EFA\u8BAE\u53EA\u80FD\u662F change \u6216 hold",
        taskId
      );
    }
    requireArray(assessment, "continuity_locks", issues, taskId, prefix);
  });
}
function expectedMustSeeIds(brief) {
  return brief.director_shot_plan.flatMap((shot) => shot.must_see_requirements.map((item) => item.requirement_id));
}
function compareExactIds(expected, actual, code, path2, label, issues, taskId) {
  const counts = /* @__PURE__ */ new Map();
  actual.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
  const missing = expected.filter((id) => !counts.has(id));
  const unexpected = [...counts.keys()].filter((id) => !expected.includes(id));
  const duplicated = [...counts].filter(([, count]) => count !== 1).map(([id]) => id);
  if (missing.length || unexpected.length || duplicated.length) {
    report2(
      issues,
      code,
      path2,
      `${label}\u5FC5\u987B\u9010\u9879\u4E14\u53EA\u56DE\u7B54\u4E00\u6B21\uFF1B\u7F3A\u5C11\uFF1A${missing.join("\u3001") || "\u65E0"}\uFF1B\u591A\u4F59\uFF1A${unexpected.join("\u3001") || "\u65E0"}\uFF1B\u91CD\u590D\uFF1A${duplicated.join("\u3001") || "\u65E0"}`,
      taskId
    );
  }
}
function validateCameraVisibilityCoverage(result, brief, issues, taskId) {
  const actualIds = [];
  const cuts = Array.isArray(result.cuts) ? result.cuts : [];
  cuts.forEach((rawCut, cutIndex) => {
    const cut = isRecord3(rawCut) ? rawCut : {};
    const coverage = requireArray(cut, "visibility_coverage", issues, taskId, `parent.result.cuts[${cutIndex}]`);
    coverage.forEach((rawItem, itemIndex) => {
      const item = isRecord3(rawItem) ? rawItem : {};
      const prefix = `parent.result.cuts[${cutIndex}].visibility_coverage[${itemIndex}]`;
      requireRecordStrings(item, [
        "requirement_id",
        "coverage_status",
        "time_range",
        "view_angle_and_subject_orientation",
        "framing_and_scale",
        "occlusion",
        "focus_and_depth",
        "coverage_method"
      ], issues, taskId, prefix);
      const id = text3(item.requirement_id);
      if (id) actualIds.push(id);
      const status = text3(item.coverage_status);
      if (!(/* @__PURE__ */ new Set(["covered", "partial", "not_covered"])).has(status)) {
        report2(issues, "handoff_camera_coverage_status", `${prefix}.coverage_status`, "\u6444\u5F71\u8986\u76D6\u72B6\u6001\u53EA\u80FD\u662F covered\u3001partial \u6216 not_covered", taskId);
      }
      if (text3(result.status) === "complete" && status !== "covered") {
        report2(issues, "handoff_camera_uncovered", prefix, "\u6444\u5F71 handoff \u4E3A complete \u65F6\uFF0C\u6BCF\u9879\u5FC5\u89C1\u8981\u6C42\u90FD\u5FC5\u987B\u771F\u5B9E covered", taskId);
      }
    });
  });
  compareExactIds(expectedMustSeeIds(brief), actualIds, "handoff_camera_visibility_coverage", "parent.result.cuts.visibility_coverage", "\u6444\u5F71\u8986\u76D6", issues, taskId);
}
function validateLightingCoverage(result, brief, issues, taskId, body) {
  const visibility = requireArray(result, "critical_visibility_assessments", issues, taskId);
  const visibilityIds = [];
  visibility.forEach((rawItem, index) => {
    const item = isRecord3(rawItem) ? rawItem : {};
    const prefix = `parent.result.critical_visibility_assessments[${index}]`;
    requireRecordStrings(item, ["requirement_id", "time_range", "subject_detail", "lighting_support", "readable_result"], issues, taskId, prefix);
    requireArray(item, "limitations", issues, taskId, prefix);
    const id = text3(item.requirement_id);
    if (id) visibilityIds.push(id);
  });
  compareExactIds(lightingRequirementIds(brief, body), visibilityIds, "handoff_lighting_visibility_coverage", "parent.result.critical_visibility_assessments", "\u706F\u5149\u53EF\u8BFB\u6027\u8BC4\u4F30", issues, taskId);
  const changeIds = (Array.isArray(result.dramatic_change_assessments) ? result.dramatic_change_assessments : []).map((item) => isRecord3(item) ? text3(item.lighting_beat_id) : "").filter(Boolean);
  compareExactIds(
    brief.lighting_beats.map((beat) => beat.lighting_beat_id),
    changeIds,
    "handoff_lighting_beat_coverage",
    "parent.result.dramatic_change_assessments",
    "\u620F\u773C\u5149\u53D8\u5224\u65AD",
    issues,
    taskId
  );
}
function validateProduction(result, video, issues, taskId) {
  requireString(result, "location_map", issues, taskId, false);
  const contributionArrays = [
    "landmarks_and_set",
    "props_and_state",
    "materials_palette",
    "costume_appearance",
    "asset_model_route",
    "asset_prompt_components"
  ].map((field2) => requireArray(result, field2, issues, taskId));
  const surgical = requireRecord(result, "surgical_edit", issues, taskId);
  const changes = requireArray(surgical, "change", issues, taskId, "parent.result.surgical_edit");
  requireArray(surgical, "preserve_exactly", issues, taskId, "parent.result.surgical_edit");
  requireArray(result, "camera_interface_constraints", issues, taskId);
  requireArray(result, "lighting_interface_constraints", issues, taskId);
  const hasContribution = Boolean(text3(result.location_map)) || contributionArrays.some((items) => items.length > 0) || changes.length > 0;
  if (!hasContribution) {
    report2(
      issues,
      "handoff_professional_empty",
      "parent.result",
      `\u7F8E\u672F ${video ? "\u89C6\u9891" : "\u56FE\u50CF/\u8D44\u4EA7"} handoff \u5FC5\u987B\u5305\u542B\u81F3\u5C11\u4E00\u9879\u53EF\u6574\u5408\u7684\u4E13\u4E1A\u8D21\u732E`,
      taskId
    );
  }
  const assetGroups = requireArray(result, "asset_groups", issues, taskId);
  if (assetGroups.length === 0) {
    report2(
      issues,
      "handoff_asset_groups_empty",
      "parent.result.asset_groups",
      "\u7F8E\u672F\u5B8C\u6210\u7ED3\u679C\u5FC5\u987B\u5305\u542B\u53EF\u7ACB\u5373\u843D\u753B\u5E03\u7684\u4EBA\u7269\u3001\u573A\u666F\u6216\u91CD\u8981\u9053\u5177\u8D44\u4EA7\u7EC4",
      taskId
    );
  }
  assetGroups.forEach((rawGroup, groupIndex) => {
    const group = isRecord3(rawGroup) ? rawGroup : {};
    const prefix = `parent.result.asset_groups[${groupIndex}]`;
    requireString(group, "name", issues, taskId, true, prefix);
    requireString(group, "groupKey", issues, taskId, true, prefix);
    requireString(group, "assetType", issues, taskId, true, prefix);
    const parent = requireRecord(group, "parentGroup", issues, taskId, prefix);
    requireRecordStrings(parent, ["key", "name"], issues, taskId, `${prefix}.parentGroup`);
    const nodes = requireArray(group, "nodes", issues, taskId, prefix);
    if (nodes.length === 0) report2(issues, "handoff_asset_nodes_empty", `${prefix}.nodes`, "\u8D44\u4EA7\u7EC4\u5FC5\u987B\u5305\u542B\u81F3\u5C11\u4E00\u4E2A\u63D0\u793A\u8BCD\u8282\u70B9", taskId);
    nodes.forEach((rawNode, nodeIndex) => {
      const node = isRecord3(rawNode) ? rawNode : {};
      requireRecordStrings(node, ["assetId", "referenceTag", "title", "prompt"], issues, taskId, `${prefix}.nodes[${nodeIndex}]`);
      const title = text3(node.title);
      const referenceTag = text3(node.referenceTag);
      if (title && referenceTag && referenceTag !== `@${title}`) {
        report2(
          issues,
          "handoff_asset_reference_name",
          `${prefix}.nodes[${nodeIndex}].referenceTag`,
          `\u7F8E\u672F\u8D44\u4EA7 referenceTag \u5FC5\u987B\u7CBE\u786E\u7B49\u4E8E\u753B\u5E03\u6807\u9898 @${title}`,
          taskId
        );
      }
    });
  });
}
function validateProfessionalCut(department, cut, issues, taskId, index, requireEmotionCameraResponse = false) {
  const prefix = `parent.result.cuts[${index}]`;
  requireArray(cut, "continuity_locks", issues, taskId, prefix);
  if (department === "cinematographer") {
    const camera = requireRecord(cut, "camera", issues, taskId, prefix);
    requireRecordStrings(camera, ["position", "framing", "movement"], issues, taskId, `${prefix}.camera`);
    requireArray(cut, "first_frame_subjects", issues, taskId, prefix);
    requireString(cut, "focus_depth", issues, taskId, true, prefix);
    if (requireEmotionCameraResponse) {
      requireString(cut, "emotion_source_shot_id", issues, taskId, true, prefix);
      requireString(cut, "movement_rationale", issues, taskId, true, prefix);
    }
  } else if (department === "gaffer") {
    requireString(cut, "key_direction", issues, taskId, true, prefix);
    requireString(cut, "exposure", issues, taskId, true, prefix);
    requireArray(cut, "practicals_and_shadows", issues, taskId, prefix);
  } else {
    requireArray(cut, "visible_set_and_landmarks", issues, taskId, prefix);
    requireArray(cut, "props_and_state", issues, taskId, prefix);
    requireString(cut, "path_clearance", issues, taskId, true, prefix);
  }
}
function validateCompletionMetadata(task, department, result, issues) {
  const metadata = completionEvidence(task, department, issues);
  if (!metadata) return;
  for (const field2 of ["root_task_id", "task_id", "brief_id", "brief_hash", "schema", "role", "status"]) {
    if (metadata[field2] !== result[field2]) {
      report2(
        issues,
        `completion_metadata_${field2}`,
        `task.runs[-1].metadata.${field2}`,
        `\u5B8C\u6210 metadata.${field2} \u5FC5\u987B\u4E0E\u5B8C\u6574 handoff \u4E00\u81F4`,
        task.id
      );
    }
  }
}
function validateDepartmentHandoff(input) {
  if (input.brief.delivery_policy !== "delivery-first/v1" || input.department === "production-designer") return validateDepartmentHandoffStrict(input);
  const local = [];
  const decisions = validateDepartmentHandoffStrict({ ...input, issues: local });
  for (const issue2 of local) {
    if (/^handoff_(?:professional_|camera_|lighting_|decisions$|decision_id$)/.test(issue2.code)) {
      issue2.severity = "warning";
      issue2.autoRework = false;
    }
  }
  const hasContent = (value) => typeof value === "string" ? Boolean(value.trim()) : Array.isArray(value) ? value.some(hasContent) : isRecord3(value) && Object.values(value).some(hasContent);
  const bookkeeping = /* @__PURE__ */ new Set(["cut_id", "duration", "emotion_source_shot_id", "continuity_locks", "risks", "assumptions", "visibility_coverage"]);
  const cuts = Array.isArray(input.result.cuts) ? input.result.cuts : [];
  if (!cuts.length) local.push({ code: "handoff_empty", path: "parent.result.cuts", message: sourceText("provideTheActualDepartmentalPlanNotOnlyIdentity"), taskId: input.task.id });
  cuts.forEach((cut, index) => {
    if (!isRecord3(cut) || !Object.entries(cut).some(([key2, value]) => !bookkeeping.has(key2) && hasContent(value))) {
      local.push({
        code: "handoff_empty",
        path: `parent.result.cuts[${index}]`,
        message: sourceText("isMissingTheDepartmentalPlanCompleteThisSection", { value1: isRecord3(cut) ? text3(cut.cut_id) : index }),
        taskId: input.task.id
      });
    }
  });
  input.issues.push(...local);
  return decisions;
}
function validateDepartmentHandoffStrict(input) {
  const { department, result, task, brief, expectedSchema, issues } = input;
  if (brief.creative_workflow === CREATIVE_WORKFLOW && department !== "production-designer") {
    validateCreativeHandoff(result, department, brief, task.id, issues);
    validateCompletionMetadata(task, department, result, issues);
    return [];
  }
  for (const issue2 of professionalHandoffIssues(task.body, department, result)) {
    report2(issues, "handoff_professional_language", `parent.result.${issue2.path}`, issue2.message, task.id);
  }
  const expected = [
    ["schema", expectedSchema],
    ["role", department],
    ["root_task_id", brief.brief_id],
    ["task_id", task.id],
    ["brief_id", brief.brief_id],
    ["brief_hash", brief.brief_hash],
    ["task_kind", brief.task_kind],
    ["format_mode", brief.format_mode]
  ];
  for (const [field2, wanted] of expected) {
    if (result[field2] !== wanted) {
      report2(issues, `handoff_${field2}`, `parent.result.${field2}`, `${field2} \u5FC5\u987B\u662F ${String(wanted)}`, task.id);
    }
  }
  requireString(result, "not_applicable_reason", issues, task.id, false);
  for (const field2 of ["continuity_locks", "risks", "assumptions"]) requireArray(result, field2, issues, task.id);
  const status = text3(result.status);
  if (!(/* @__PURE__ */ new Set(["complete", "needs_director_decision"])).has(status)) {
    report2(
      issues,
      "handoff_status",
      "parent.result.status",
      "required department \u53EA\u80FD complete \u6216 needs_director_decision",
      task.id
    );
  }
  const decisions = decisionIds(result.director_decisions_needed, issues, task.id);
  if (status === "needs_director_decision") {
    report2(
      issues,
      "department_revision_required",
      "parent.result.status",
      "\u95EE\u9898\u62A5\u544A\u4E0D\u80FD\u7528\u4E8E\u6700\u7EC8\u63D0\u793A\u8BCD\uFF1B\u987B\u53D6\u5F97\u5BFC\u6F14\u88C1\u51B3\u540E\u540C\u4E00\u7248\u672C\u7684 complete \u90E8\u95E8\u4EA4\u63A5\uFF0Cmetadata.resolutions \u4E0D\u80FD\u4EE3\u66FF\u90E8\u95E8\u590D\u6838",
      task.id
    );
  }
  if (status === "complete" && decisions.length > 0) {
    report2(
      issues,
      "handoff_status_decisions",
      "parent.result.status",
      "\u5B58\u5728\u5F85\u88C1\u51B3\u9879\u65F6 status \u5FC5\u987B\u662F needs_director_decision",
      task.id
    );
  }
  if (status === "needs_director_decision" && decisions.length === 0) {
    report2(
      issues,
      "handoff_decision_required",
      "parent.result.director_decisions_needed",
      "needs_director_decision \u5FC5\u987B\u5217\u51FA\u5F85\u88C1\u51B3\u9879",
      task.id
    );
  }
  const video = brief.task_kind === "video_prompt";
  if (department === "cinematographer") validateCamera(result, video, issues, task.id);
  else if (department === "gaffer") validateLighting(result, video, issues, task.id);
  else validateProduction(result, video, issues, task.id);
  if (video) {
    if (!durationMatches(result.total_duration, brief.total_duration)) {
      report2(issues, "handoff_total_duration", "parent.result.total_duration", "\u90E8\u95E8\u603B\u65F6\u957F\u5FC5\u987B\u4E0E brief \u4E00\u81F4", task.id);
    }
    const cuts = Array.isArray(result.cuts) ? result.cuts : null;
    if (!cuts) {
      report2(issues, "handoff_cuts", "parent.result.cuts", "\u89C6\u9891 handoff.cuts \u5FC5\u987B\u662F\u6570\u7EC4", task.id);
    } else {
      if (cuts.length !== brief.cut_plan.length) {
        report2(issues, "handoff_cut_ids", "parent.result.cuts", "\u90E8\u95E8 CUT \u6570\u5FC5\u987B\u4E0E brief \u4E00\u81F4", task.id);
      }
      for (let index = 0; index < Math.max(cuts.length, brief.cut_plan.length); index += 1) {
        const actual = cuts[index];
        const wanted = brief.cut_plan[index];
        if (!wanted || !isRecord3(actual) || text3(actual.cut_id) !== wanted.cut_id) {
          report2(
            issues,
            "handoff_cut_ids",
            `parent.result.cuts[${index}].cut_id`,
            "\u90E8\u95E8 CUT id \u4E0E\u987A\u5E8F\u5FC5\u987B\u548C brief \u5B8C\u5168\u4E00\u81F4",
            task.id
          );
          continue;
        }
        if (!durationMatches(actual.duration, wanted.duration)) {
          report2(
            issues,
            "handoff_cut_duration",
            `parent.result.cuts[${index}].duration`,
            "\u90E8\u95E8 CUT \u65F6\u957F\u5FC5\u987B\u4E0E brief \u4E00\u81F4",
            task.id
          );
        }
        if (department === "cinematographer" && brief.schema === "crew-brief/v3" && text3(actual.emotion_source_shot_id) !== text3(wanted.director_shot_id)) {
          report2(
            issues,
            "handoff_camera_emotion_source",
            `parent.result.cuts[${index}].emotion_source_shot_id`,
            `\u6444\u5F71 CUT \u5FC5\u987B\u6307\u56DE\u5BFC\u6F14\u955C\u5934 ${text3(wanted.director_shot_id)}`,
            task.id
          );
        }
        validateProfessionalCut(
          department,
          actual,
          issues,
          task.id,
          index,
          brief.schema === "crew-brief/v3"
        );
      }
    }
    if (department === "cinematographer") validateCameraVisibilityCoverage(result, brief, issues, task.id);
    if (department === "gaffer") validateLightingCoverage(result, brief, issues, task.id, task.body);
  } else if (!Array.isArray(result.cuts) || result.cuts.length !== 0 || text3(result.total_duration)) {
    report2(
      issues,
      "handoff_still_timeline",
      "parent.result.cuts",
      "\u56FE\u50CF/\u8D44\u4EA7 handoff \u7684 cuts \u4E0E total_duration \u5FC5\u987B\u4E3A\u7A7A",
      task.id
    );
  }
  validateCompletionMetadata(task, department, result, issues);
  return decisions;
}

// electron/kanban/directorPlanContract.ts
var PERFORMANCE_KINDS = /* @__PURE__ */ new Set(["dialogue", "acting", "listener_reaction", "movement", "hold"]);
var PERFORMANCE_READABILITY = /* @__PURE__ */ new Set(["relationship", "full_body_action", "posture", "gesture_prop", "facial_expression", "eye_detail"]);
function integer(value, minimum = 0) {
  return Number.isInteger(value) && value >= minimum ? value : null;
}
function normalizeDirectorNumeric(value, allowSecondSuffix = false) {
  if (allowSecondSuffix) return normalizeCrewSeconds(value);
  if (typeof value !== "string") return value;
  const source = value.trim();
  const pattern = allowSecondSuffix ? /^[-+]?\d+(?:\.\d+)?(?:\s*(?:s|秒))?$/i : /^[-+]?\d+(?:\.\d+)?$/;
  if (!pattern.test(source)) return value;
  const number = Number(source.replace(/\s*(?:s|秒)\s*$/i, ""));
  return Number.isFinite(number) ? number : value;
}
function add(issues, code, path2, message, taskId) {
  issues.push({ code, path: path2, message, taskId });
}
function record4(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function strings(value) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) return null;
  return value.map((item) => String(item).trim());
}
function normalizeDirectorBriefV3Parts(source) {
  const isCreativeOrDeliveryFirst = source.delivery_policy === "delivery-first/v1" || source.creative_workflow === "director-acting-dp/v1";
  const perfBlocksRaw = Array.isArray(source.performance_blocks) ? source.performance_blocks : isCreativeOrDeliveryFirst ? [] : null;
  const covPlanRaw = Array.isArray(source.coverage_plan) ? source.coverage_plan : isCreativeOrDeliveryFirst ? [] : null;
  const dirShotPlanRaw = Array.isArray(source.director_shot_plan) ? source.director_shot_plan : isCreativeOrDeliveryFirst ? [] : null;
  const lightBeatsRaw = Array.isArray(source.lighting_beats) ? source.lighting_beats : isCreativeOrDeliveryFirst ? [] : null;
  if (!perfBlocksRaw || !covPlanRaw || !dirShotPlanRaw || !lightBeatsRaw) return null;
  const actingSource = record4(source.acting_direction) ? source.acting_direction : null;
  const actingCharacters = actingSource && Array.isArray(actingSource.characters) ? actingSource.characters.map((item) => record4(item) ? {
    name: String(item.name || "").trim(),
    master_profile: String(item.master_profile || "").trim(),
    scene_objective: String(item.scene_objective || "").trim(),
    obstacle_stakes: String(item.obstacle_stakes || "").trim(),
    strategy_and_visible_beats: strings(item.strategy_and_visible_beats) ?? [],
    subtext: String(item.subtext || "").trim(),
    body_breath_business: String(item.body_breath_business || "").trim(),
    eye_life_listening: String(item.eye_life_listening || "").trim(),
    voice_identity: String(item.voice_identity || "").trim(),
    spatial_relationship: String(item.spatial_relationship || "").trim(),
    state_inertia: String(item.state_inertia || "").trim()
  } : null) : [];
  const actingDirection = actingSource && actingCharacters.every(Boolean) ? {
    schema: String(actingSource.schema || "").trim(),
    status: String(actingSource.status || "").trim(),
    not_applicable_reason: String(actingSource.not_applicable_reason || "").trim(),
    characters: actingCharacters,
    ensemble_reaction_chain: strings(actingSource.ensemble_reaction_chain) ?? [],
    timing_constraints: strings(actingSource.timing_constraints) ?? [],
    performance_scale_score: normalizeDirectorNumeric(actingSource.performance_scale_score),
    quality_check_passed: actingSource.quality_check_passed === true,
    risks: strings(actingSource.risks) ?? []
  } : void 0;
  const performanceBlocks = perfBlocksRaw.map((item) => record4(item) ? {
    ...typeof item.cut_id === "string" ? { cut_id: item.cut_id } : {},
    block_id: String(item.block_id || "").trim(),
    kind: String(item.kind || "").trim(),
    start_seconds: normalizeCrewSeconds(item.start_seconds),
    end_seconds: normalizeCrewSeconds(item.end_seconds),
    participants: strings(item.participants) ?? [],
    audible_speaker: String(item.audible_speaker || "").trim(),
    ...item.text !== void 0 ? { text: String(item.text || "").trim() } : {},
    ...item.timing_unit !== void 0 ? { timing_unit: String(item.timing_unit || "").trim() } : {},
    ...item.spoken_units !== void 0 ? { spoken_units: normalizeDirectorNumeric(item.spoken_units) } : {},
    ...item.units_per_second !== void 0 ? { units_per_second: normalizeDirectorNumeric(item.units_per_second) } : {},
    ...item.performance_padding_seconds !== void 0 ? { performance_padding_seconds: normalizeCrewSeconds(item.performance_padding_seconds) } : {},
    ...item.cut_forbidden === true ? { cut_forbidden: true } : {}
  } : null);
  const coveragePlan = covPlanRaw.map((item) => record4(item) ? {
    coverage_id: String(item.coverage_id || "").trim(),
    start_seconds: normalizeCrewSeconds(item.start_seconds),
    end_seconds: normalizeCrewSeconds(item.end_seconds),
    visual_subjects: strings(item.visual_subjects) ?? [],
    audible_speaker: String(item.audible_speaker || "").trim(),
    must_see: strings(item.must_see) ?? [],
    must_hear: strings(item.must_hear) ?? []
  } : null);
  const directorShots = dirShotPlanRaw.map((item) => record4(item) ? {
    shot_id: String(item.shot_id || "").trim(),
    start_seconds: normalizeCrewSeconds(item.start_seconds),
    end_seconds: normalizeCrewSeconds(item.end_seconds),
    coverage_ids: strings(item.coverage_ids) ?? [],
    emotional_pressure: String(item.emotional_pressure || "").trim(),
    audience_effect: String(item.audience_effect || "").trim(),
    visible_beat_change: String(item.visible_beat_change || "").trim(),
    camera_design_request: String(item.camera_design_request || "").trim(),
    must_see_requirements: Array.isArray(item.must_see_requirements) ? item.must_see_requirements.map((requirement) => record4(requirement) ? {
      requirement_id: String(requirement.requirement_id || "").trim(),
      time_range: String(requirement.time_range || "").trim(),
      subject: String(requirement.subject || "").trim(),
      dramatic_information: String(requirement.dramatic_information || "").trim(),
      observable_evidence: String(requirement.observable_evidence || "").trim(),
      required_readability: String(requirement.required_readability || "").trim()
    } : null) : []
  } : null);
  const lightingBeats = lightBeatsRaw.map((item) => record4(item) ? {
    lighting_beat_id: String(item.lighting_beat_id || "").trim(),
    time_range: String(item.time_range || "").trim(),
    dramatic_event: String(item.dramatic_event || "").trim(),
    dramatic_purpose: String(item.dramatic_purpose || "").trim()
  } : null);
  if (performanceBlocks.some((item) => !item) || coveragePlan.some((item) => !item) || directorShots.some((item) => !item || item.must_see_requirements.some((requirement) => !requirement)) || lightingBeats.some((item) => !item)) return null;
  return {
    ...actingDirection ? { acting_direction: actingDirection } : {},
    performance_blocks: performanceBlocks,
    coverage_plan: coveragePlan,
    director_shot_plan: directorShots,
    lighting_beats: lightingBeats
  };
}
function validateDirectorBriefV3(brief, issues, taskId) {
  const total = integer(brief.total_duration, 1);
  if (brief.task_kind !== "video_prompt" || total === null) {
    add(issues, "director_plan_identity", "brief", "V3 \u89C6\u9891\u5BFC\u6F14\u8BA1\u5212\u5FC5\u987B\u5177\u6709\u6B63\u6574\u6570\u65F6\u957F", taskId);
    return;
  }
  if (typeof brief.performance_required !== "boolean") {
    add(issues, "performance_required", "brief.performance_required", "v3 \u89C6\u9891\u5FC5\u987B\u660E\u786E\u662F\u5426\u9700\u8981\u4EBA\u7269\u8868\u6F14", taskId);
  }
  const actingCharacters = /* @__PURE__ */ new Map();
  if (brief.performance_required) {
    const acting = brief.acting_direction;
    if (!acting || acting.schema !== "acting-direction-handoff/v2" || acting.status !== "complete") {
      add(issues, "acting_direction_contract", "brief.acting_direction", "\u9700\u8981\u4EBA\u7269\u8868\u6F14\u65F6\u5FC5\u987B\u4FDD\u5B58\u5B8C\u6574 acting-direction-handoff/v2", taskId);
    } else {
      if (!acting.characters.length || acting.performance_scale_score < 4 || acting.performance_scale_score > 5 || !acting.quality_check_passed) {
        add(issues, "acting_direction_quality", "brief.acting_direction", "\u8868\u6F14\u4EA4\u63A5\u5FC5\u987B\u5305\u542B\u4EBA\u7269\uFF0C\u5E76\u901A\u8FC7\u539F\u7248 4+ \u8868\u6F14\u8BC4\u5206\u4E0E\u53D1\u9001\u524D\u68C0\u67E5", taskId);
      }
      acting.characters.forEach((character, index) => {
        const path2 = `brief.acting_direction.characters[${index}]`;
        const required2 = [
          "name",
          "master_profile",
          "scene_objective",
          "obstacle_stakes",
          "subtext",
          "body_breath_business",
          "eye_life_listening",
          "spatial_relationship",
          "state_inertia"
        ];
        for (const field2 of required2) {
          if (!character[field2].trim()) add(issues, "acting_character_profile", `${path2}.${field2}`, `${field2} \u4E0D\u80FD\u4E3A\u7A7A\uFF1B\u53EA\u8865\u9F50\u8BE5\u5B57\u6BB5\uFF0C\u4FDD\u7559\u5DF2\u5199\u5185\u5BB9`, taskId);
        }
        if (character.master_profile.trim() && character.master_profile.trim().length < 80) {
          add(issues, "acting_character_profile", `${path2}.master_profile`, `\u4EBA\u7269\u4E3B\u6863\u81F3\u5C1180\u5B57\u7B26\uFF0C\u5F53\u524D${character.master_profile.trim().length}\u5B57\u7B26`, taskId);
        }
        const beats = character.strategy_and_visible_beats;
        if (beats.length < 2 || beats.length > 4) {
          add(issues, "acting_character_profile", `${path2}.strategy_and_visible_beats`, `\u7B56\u7565\u5206\u7EC4\u5E94\u4E3A2\u20134\u9879\uFF0C\u5F53\u524D${beats.length}\u9879\uFF1B\u5408\u5E76\u6216\u8865\u8DB3\u7B56\u7565\u5206\u7EC4\uFF0C\u4FDD\u7559\u6240\u6709\u5DF2\u6709\u8868\u6F14\u52A8\u4F5C\u4E0E\u65F6\u5E8F`, taskId);
        }
        beats.forEach((beat, beatIndex) => {
          if (!beat.trim()) add(issues, "acting_character_profile", `${path2}.strategy_and_visible_beats[${beatIndex}]`, "\u7B56\u7565\u8282\u62CD\u4E0D\u80FD\u4E3A\u7A7A", taskId);
        });
        if (actingCharacters.has(character.name)) {
          add(issues, "acting_character_profile", `${path2}.name`, "\u4EBA\u7269\u59D3\u540D\u91CD\u590D\uFF0C\u987B\u4E0E\u672C\u573A\u552F\u4E00\u4EBA\u7269\u5BF9\u5E94", taskId);
        }
        actingCharacters.set(character.name, character);
      });
      if (acting.characters.length > 1 && acting.ensemble_reaction_chain.length === 0) {
        add(issues, "acting_ensemble_chain", "brief.acting_direction.ensemble_reaction_chain", "\u591A\u4EBA\u8868\u6F14\u5FC5\u987B\u660E\u786E\u9519\u5CF0\u7684\u7FA4\u620F\u53CD\u5E94\u94FE", taskId);
      }
    }
  }
  if (!brief.performance_required && brief.acting_direction && (brief.acting_direction.status !== "not_applicable" || !brief.acting_direction.not_applicable_reason.trim())) {
    add(issues, "acting_direction_not_applicable", "brief.acting_direction", "\u65E0\u4EBA\u7269\u8868\u6F14\u65F6\uFF0C\u82E5\u63D0\u4F9B\u8868\u6F14\u4EA4\u63A5\u5219\u5FC5\u987B\u660E\u786E not_applicable \u53CA\u7406\u7531", taskId);
  }
  if (!brief.lighting_beats.length) {
    add(issues, "lighting_beats_empty", "brief.lighting_beats", "\u6BCF\u4E2A\u89C6\u9891\u5BFC\u6F14\u8BA1\u5212\u81F3\u5C11\u63D0\u51FA\u4E00\u4E2A\u620F\u773C\u5149\u53D8\u5224\u65AD\u95EE\u9898", taskId);
  }
  const lightingBeatIds = /* @__PURE__ */ new Set();
  brief.lighting_beats.forEach((beat, index) => {
    if (!beat.lighting_beat_id || lightingBeatIds.has(beat.lighting_beat_id) || !beat.time_range || !beat.dramatic_event || !beat.dramatic_purpose) {
      add(issues, "lighting_beat", `brief.lighting_beats[${index}]`, "\u620F\u773C\u5149\u53D8\u95EE\u9898\u5FC5\u987B\u6709\u552F\u4E00 id\u3001\u65F6\u6BB5\u3001\u620F\u5267\u4E8B\u4EF6\u548C\u76EE\u7684", taskId);
    }
    lightingBeatIds.add(beat.lighting_beat_id);
  });
  if (brief.performance_required && !brief.performance_blocks.length || !brief.coverage_plan.length || !brief.director_shot_plan.length || !brief.cut_plan.length) {
    add(issues, "director_plan_empty", "brief", "\u8868\u6F14\u65F6\u95F4\u5757\u3001\u8986\u76D6\u3001\u5BFC\u6F14\u955C\u5934\u548C\u6280\u672F CUT \u5747\u4E0D\u5F97\u4E3A\u7A7A", taskId);
  }
  const blocks = /* @__PURE__ */ new Map();
  brief.performance_blocks.forEach((block, index) => {
    const start = integer(block.start_seconds);
    const end = integer(block.end_seconds, 1);
    const path2 = `brief.performance_blocks[${index}]`;
    if (!block.block_id || blocks.has(block.block_id)) {
      add(issues, "performance_block", `${path2}.block_id`, `block_id \u5FC5\u987B\u975E\u7A7A\u4E14\u552F\u4E00\uFF0C\u5F53\u524D\u4E3A ${JSON.stringify(block.block_id)}`, taskId);
      return;
    }
    if (start === null || end === null || start >= end || end > total) {
      add(
        issues,
        "performance_block",
        path2,
        `\u8868\u6F14\u5757 ${block.block_id} \u65F6\u95F4 ${String(block.start_seconds)}\u2013${String(block.end_seconds)} \u79D2\u65E0\u6548\uFF1B\u987B\u5728 0\u2013${total} \u79D2\u5185\u4E14\u8D77\u70B9\u5C0F\u4E8E\u7EC8\u70B9`,
        taskId
      );
      return;
    }
    const audioOnly = block.kind === "dialogue" && (isNarrationVoice(block.audible_speaker) || Array.isArray(brief.audio_only_speakers) && brief.audio_only_speakers.includes(block.audible_speaker));
    if (!block.participants.length && !audioOnly && block.kind !== "movement" && block.kind !== "hold") {
      add(
        issues,
        "performance_block",
        `${path2}.participants`,
        `${block.block_id} \u7684 ${block.kind} \u987B\u6709\u5B9E\u9645\u8868\u6F14\u8005\uFF1B\u7EAF\u65C1\u767D\u53EF\u7559\u7A7A\uFF0C\u73AF\u5883\u8FD0\u52A8\u6216\u7A7A\u955C\u5E94\u4F7F\u7528 movement/hold`,
        taskId
      );
    }
    if (!PERFORMANCE_KINDS.has(block.kind)) {
      add(
        issues,
        "performance_kind",
        `${path2}.kind`,
        `kind=${JSON.stringify(block.kind)} \u65E0\u6548\uFF1B\u53EA\u80FD\u662F ${[...PERFORMANCE_KINDS].join("\u3001")}`,
        taskId
      );
      blocks.set(block.block_id, block);
      return;
    }
    if (block.kind === "dialogue") {
      if (!block.text?.trim() || !block.audible_speaker || !audioOnly && block.participants.length > 0 && !block.participants.includes(block.audible_speaker)) {
        add(
          issues,
          "performance_dialogue",
          path2,
          `\u5BF9\u767D\u5757\u987B\u6709\u539F\u6587\uFF1B\u8BF4\u8BDD\u4EBA ${JSON.stringify(block.audible_speaker)} \u5E94\u5C5E\u4E8E participants=${JSON.stringify(block.participants)}\uFF0C\u7EAF\u65C1\u767D\u53EF\u5728\u955C\u5916\u53D1\u58F0`,
          taskId
        );
      }
      const hanCount = [...block.text || ""].filter((character) => /[\p{Script=Han}]/u.test(character)).length;
      const wordCount = (block.text || "").match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)?/g)?.length ?? 0;
      const spokenUnits = Number(block.spoken_units);
      const rate = Number(block.units_per_second);
      const padding = Number(block.performance_padding_seconds);
      const supportedUnit = (/* @__PURE__ */ new Set(["han_characters", "words", "timed_source_seconds"])).has(String(block.timing_unit));
      if (!supportedUnit) {
        add(issues, "performance_dialogue_timing_unit", `${path2}.timing_unit`, "\u8BA1\u65F6\u5355\u4F4D\u5FC5\u987B\u662F han_characters\u3001words \u6216 timed_source_seconds", taskId);
      }
      if (!Number.isFinite(spokenUnits) || spokenUnits <= 0) {
        add(issues, "performance_dialogue_spoken_units", `${path2}.spoken_units`, "spoken_units \u5FC5\u987B\u662F\u6B63\u6709\u9650\u6570", taskId);
      }
      if (!Number.isFinite(rate) || rate <= 0) {
        add(issues, "performance_dialogue_rate", `${path2}.units_per_second`, "units_per_second \u5FC5\u987B\u662F\u6B63\u6709\u9650\u6570", taskId);
      }
      if (!Number.isFinite(padding) || padding < 0) {
        add(issues, "performance_dialogue_padding", `${path2}.performance_padding_seconds`, "performance_padding_seconds \u5FC5\u987B\u662F\u975E\u8D1F\u6709\u9650\u6570", taskId);
      }
      const expectedUnits = block.timing_unit === "han_characters" ? hanCount : wordCount;
      if ((block.timing_unit === "han_characters" || block.timing_unit === "words") && Number.isFinite(spokenUnits) && spokenUnits > 0 && spokenUnits !== expectedUnits) {
        const label = block.timing_unit === "han_characters" ? "\u4E2A\u6C49\u5B57" : "\u4E2A\u5355\u8BCD";
        add(issues, "performance_dialogue_text_count", `${path2}.spoken_units`, `\u7533\u62A5 ${spokenUnits}\uFF0C\u4F46\u6587\u672C\u5B9E\u9645\u5305\u542B ${expectedUnits}${label}`, taskId);
      }
      if (Number.isFinite(spokenUnits) && spokenUnits > 0 && Number.isFinite(rate) && rate > 0 && Number.isFinite(padding) && padding >= 0 && end !== null && start !== null) {
        const expectedDuration = Math.ceil(spokenUnits / rate + padding);
        const actualDuration = end - start;
        if (actualDuration !== expectedDuration) {
          add(issues, "performance_dialogue_interval", path2, `\u533A\u95F4\u4E3A ${actualDuration} \u79D2\uFF0C\u4F46\u6309 ceil(spoken_units / units_per_second + performance_padding_seconds) \u5E94\u4E3A ${expectedDuration} \u79D2`, taskId);
        }
      }
    } else {
      if (block.audible_speaker) {
        add(issues, "performance_speaker", `brief.performance_blocks[${index}]`, "\u975E\u5BF9\u767D\u8868\u6F14\u5757\u4E0D\u5F97\u58F0\u660E\u8BF4\u8BDD\u4EBA", taskId);
      }
      if (!block.text?.trim() || block.text.trim().length < 8) {
        add(issues, "performance_observable_behavior", `brief.performance_blocks[${index}].text`, "\u975E\u5BF9\u767D\u8868\u6F14\u5757\u5FC5\u987B\u5199\u53EF\u89C2\u5BDF\u3001\u53EF\u62CD\u6444\u7684\u5177\u4F53\u884C\u4E3A", taskId);
      }
    }
    if (brief.performance_required) {
      const unknown = block.participants.filter((participant) => !actingCharacters.has(participant));
      if (unknown.length) {
        add(issues, "performance_character_profile", `brief.performance_blocks[${index}].participants`, `\u8868\u6F14\u4EBA\u7269\u7F3A\u5C11\u4E3B\u6863\uFF1A${unknown.join("\u3001")}`, taskId);
      }
      if (block.kind === "dialogue" && block.audible_speaker && !audioOnly && !actingCharacters.get(block.audible_speaker)?.voice_identity.trim()) {
        add(issues, "performance_voice_identity", `brief.performance_blocks[${index}].audible_speaker`, "\u8BF4\u8BDD\u4EBA\u7269\u5FC5\u987B\u6709\u56FA\u5B9A Voice \u8EAB\u4EFD", taskId);
      }
    }
    blocks.set(block.block_id, block);
  });
  const coverageIds = /* @__PURE__ */ new Set();
  const intervals = /* @__PURE__ */ new Map();
  const invalidCoverageRefs = /* @__PURE__ */ new Set();
  let cursor = 0;
  brief.coverage_plan.forEach((item, index) => {
    const start = integer(item.start_seconds);
    const end = integer(item.end_seconds, 1);
    if (!item.coverage_id || coverageIds.has(item.coverage_id) || start !== cursor || end === null || start === null || start >= end || end > total || item.visual_subjects.length === 0) {
      add(issues, "coverage_timeline", `brief.coverage_plan[${index}]`, "\u8986\u76D6\u8BA1\u5212\u5FC5\u987B\u4EE5\u53EF\u89C1\u4E3B\u4F53\u8FDE\u7EED\u94FA\u6EE1\u65F6\u95F4\u7EBF", taskId);
      return;
    }
    const referenced = [...item.must_see, ...item.must_hear];
    for (const blockId of referenced) {
      const block = blocks.get(blockId);
      if (!block) {
        add(issues, "coverage_block", `brief.coverage_plan[${index}]`, `\u5F15\u7528\u4E86\u4E0D\u5B58\u5728\u7684\u8868\u6F14\u5757 ${blockId}`, taskId);
        continue;
      }
      if (block.start_seconds > start || block.end_seconds < end) {
        invalidCoverageRefs.add(blockId);
        add(
          issues,
          "coverage_interval",
          `brief.coverage_plan[${index}]`,
          `\u8986\u76D6\u6BB5 ${start}\u2013${end} \u79D2\u8D8A\u51FA ${blockId} \u7684 ${block.start_seconds}\u2013${block.end_seconds} \u79D2\uFF1B\u6309\u8868\u6F14\u5757\u8FB9\u754C\u62C6\u5206\u8986\u76D6\u6BB5`,
          taskId
        );
      } else {
        intervals.set(blockId, [...intervals.get(blockId) ?? [], [start, end]]);
      }
    }
    for (const blockId of item.must_see) {
      const block = blocks.get(blockId);
      if (block?.participants.some((participant) => !item.visual_subjects.includes(participant))) {
        add(issues, "coverage_visible_subject", `brief.coverage_plan[${index}]`, `\u5FC5\u987B\u770B\u89C1 ${blockId} \u7684\u8868\u6F14\u53C2\u4E0E\u8005`, taskId);
      }
    }
    const speakers = new Set(item.must_hear.map((id) => blocks.get(id)?.audible_speaker || "").filter(Boolean));
    const expected = speakers.size === 1 ? [...speakers][0] : "";
    if (speakers.size > 1 || item.audible_speaker !== expected) {
      add(issues, "coverage_speaker", `brief.coverage_plan[${index}]`, "\u8986\u76D6\u6BB5\u7684\u53EF\u542C\u8BF4\u8BDD\u4EBA\u5FC5\u987B\u4E0E\u540C\u65F6\u53D1\u751F\u7684\u5BF9\u767D\u4E00\u81F4\u4E14\u81F3\u591A\u4E00\u4EBA", taskId);
    }
    coverageIds.add(item.coverage_id);
    cursor = end;
  });
  if (cursor !== total) add(issues, "coverage_duration", "brief.coverage_plan", "\u8986\u76D6\u8BA1\u5212\u5FC5\u987B\u7CBE\u786E\u8986\u76D6\u603B\u65F6\u957F", taskId);
  for (const [blockId, block] of blocks) {
    if (invalidCoverageRefs.has(blockId) || !PERFORMANCE_KINDS.has(block.kind)) continue;
    const wanted = block.kind === "dialogue" ? "must_hear" : "must_see";
    let blockCursor = block.start_seconds;
    for (const [start, end] of (intervals.get(blockId) ?? []).sort((a, b) => a[0] - b[0])) {
      if (start !== blockCursor) break;
      blockCursor = end;
    }
    if (blockCursor !== block.end_seconds) {
      add(issues, "performance_coverage", "brief.coverage_plan", `${blockId} \u672A\u88AB ${wanted} \u5B8C\u6574\u8986\u76D6`, taskId);
    }
  }
  const shots = /* @__PURE__ */ new Map();
  const requirementIds = /* @__PURE__ */ new Set();
  const usedCoverage = [];
  cursor = 0;
  brief.director_shot_plan.forEach((shot, index) => {
    const start = integer(shot.start_seconds);
    const end = integer(shot.end_seconds, 1);
    const path2 = `brief.director_shot_plan[${index}]`;
    let invalid = false;
    if (!shot.shot_id || shots.has(shot.shot_id)) {
      add(issues, "director_shot_id", `${path2}.shot_id`, `shot_id \u5FC5\u987B\u975E\u7A7A\u4E14\u552F\u4E00\uFF0C\u5F53\u524D\u503C\u4E3A ${JSON.stringify(shot.shot_id)}`, taskId);
      invalid = true;
    }
    if (start === null || start !== cursor) {
      add(issues, "director_shot_start", `${path2}.start_seconds`, `start_seconds \u5FC5\u987B\u662F\u8FDE\u7EED\u8D77\u70B9 ${cursor}\uFF0C\u5F53\u524D\u503C\u4E3A ${JSON.stringify(shot.start_seconds)}`, taskId);
      invalid = true;
    }
    if (end === null || start !== null && (start >= end || end > total)) {
      add(issues, "director_shot_end", `${path2}.end_seconds`, `end_seconds \u5FC5\u987B\u662F\u533A\u95F4\u5185\u6B63\u6574\u6570\u4E14\u4E0D\u8D85\u8FC7\u603B\u65F6\u957F ${total}\uFF0C\u5F53\u524D\u503C\u4E3A ${JSON.stringify(shot.end_seconds)}`, taskId);
      invalid = true;
    }
    const unknownCoverage = shot.coverage_ids.filter((id) => !coverageIds.has(id));
    if (!shot.coverage_ids.length || unknownCoverage.length) {
      add(issues, "director_shot_coverage_ids", `${path2}.coverage_ids`, `coverage_ids \u5FC5\u987B\u975E\u7A7A\u4E14\u53EA\u5F15\u7528\u771F\u5B9E\u8986\u76D6\u6BB5\uFF1B\u672A\u77E5\u503C\uFF1A${unknownCoverage.join(", ") || "\uFF08\u7A7A\uFF09"}`, taskId);
      invalid = true;
    }
    for (const [field2, value] of [
      ["emotional_pressure", shot.emotional_pressure],
      ["audience_effect", shot.audience_effect],
      ["visible_beat_change", shot.visible_beat_change]
    ]) {
      if (!String(value || "").trim()) {
        add(issues, "director_shot_emotion", `${path2}.${field2}`, "\u5BFC\u6F14\u955C\u5934\u5FC5\u987B\u7ED9\u6444\u5F71\u63D0\u4F9B\u53EF\u89C2\u5BDF\u7684\u60C5\u7EEA\u538B\u529B\u3001\u89C2\u4F17\u611F\u53D7\u4E0E\u8282\u62CD\u53D8\u5316", taskId);
        invalid = true;
      }
    }
    if (shot.camera_design_request !== "design_movement_from_emotion") {
      add(issues, "director_shot_camera_request", `${path2}.camera_design_request`, "\u5BFC\u6F14\u5FC5\u987B\u660E\u786E\u8981\u6C42\u6444\u5F71\u6839\u636E\u672C\u955C\u5934\u60C5\u7EEA\u4E0E\u8282\u62CD\u8BBE\u8BA1\u8FD0\u955C", taskId);
      invalid = true;
    }
    shot.must_see_requirements.forEach((requirement, requirementIndex) => {
      const requirementPath = `${path2}.must_see_requirements[${requirementIndex}]`;
      if (!requirement.requirement_id || requirementIds.has(requirement.requirement_id) || !requirement.time_range || !requirement.subject || !requirement.dramatic_information || !requirement.observable_evidence || !PERFORMANCE_READABILITY.has(requirement.required_readability)) {
        add(issues, "must_see_requirement", requirementPath, "\u5FC5\u89C1\u8981\u6C42\u5FC5\u987B\u6709\u552F\u4E00 id\u3001\u65F6\u6BB5\u3001\u4E3B\u4F53\u3001\u620F\u5267\u4FE1\u606F\u3001\u53EF\u89C2\u5BDF\u8BC1\u636E\u548C\u660E\u786E\u53EF\u8BFB\u5C3A\u5EA6", taskId);
        invalid = true;
      }
      requirementIds.add(requirement.requirement_id);
    });
    if (invalid) {
      return;
    }
    shots.set(shot.shot_id, shot);
    usedCoverage.push(...shot.coverage_ids);
    cursor = end;
  });
  if (cursor !== total || JSON.stringify(usedCoverage) !== JSON.stringify(brief.coverage_plan.map((item) => item.coverage_id))) {
    add(issues, "director_shot_coverage", "brief.director_shot_plan", "\u5BFC\u6F14\u955C\u5934\u5FC5\u987B\u6309\u987A\u5E8F\u65E0\u9057\u6F0F\u8986\u76D6 coverage_plan", taskId);
  }
  if (brief.performance_required && requirementIds.size === 0) {
    add(issues, "must_see_requirements_empty", "brief.director_shot_plan", "\u4EBA\u7269\u8868\u6F14\u4EFB\u52A1\u81F3\u5C11\u8981\u5411\u6444\u5F71\u548C\u706F\u5149\u63D0\u51FA\u4E00\u9879\u53EF\u9A8C\u8BC1\u7684\u5FC5\u89C1\u8981\u6C42", taskId);
  }
  const cutIds = /* @__PURE__ */ new Set();
  const segments = /* @__PURE__ */ new Map();
  cursor = 0;
  brief.cut_plan.forEach((cut, index) => {
    const duration = integer(cut.duration, 1);
    const segmentIndex = integer(cut.segment_index, 1);
    const segmentCount = integer(cut.segment_count, 1);
    const shot = shots.get(cut.director_shot_id || "");
    const boundary = cursor + (duration ?? 0);
    const path2 = `brief.cut_plan[${index}]`;
    let invalid = false;
    if (!cut.cut_id || cutIds.has(cut.cut_id)) {
      add(issues, "technical_cut_id", `${path2}.cut_id`, `cut_id \u5FC5\u987B\u975E\u7A7A\u4E14\u552F\u4E00\uFF0C\u5F53\u524D\u503C\u4E3A ${JSON.stringify(cut.cut_id)}`, taskId);
      invalid = true;
    }
    if (duration === null || duration > 30) {
      add(issues, "technical_cut_duration_value", `${path2}.duration`, `duration \u5FC5\u987B\u662F 1\u201330 \u7684\u6574\u6570\uFF0C\u5F53\u524D\u503C\u4E3A ${JSON.stringify(cut.duration)}`, taskId);
      invalid = true;
    }
    if (!shot) {
      add(issues, "technical_cut_shot_id", `${path2}.director_shot_id`, `director_shot_id \u672A\u7ED1\u5B9A\u771F\u5B9E\u5BFC\u6F14\u955C\u5934\uFF0C\u5F53\u524D\u503C\u4E3A ${JSON.stringify(cut.director_shot_id)}`, taskId);
      invalid = true;
    }
    if (segmentIndex === null || segmentCount === null || segmentIndex > segmentCount) {
      add(issues, "technical_cut_segment", path2, `segment_index/segment_count \u5FC5\u987B\u662F\u6709\u6548\u6B63\u6574\u6570\u4E14\u524D\u8005\u4E0D\u5927\u4E8E\u540E\u8005\uFF0C\u5F53\u524D\u4E3A ${JSON.stringify(cut.segment_index)}/${JSON.stringify(cut.segment_count)}`, taskId);
      invalid = true;
    }
    if (invalid) {
    } else {
      if (cursor < shot.start_seconds || boundary > shot.end_seconds) {
        add(issues, "technical_cut_shot", `brief.cut_plan[${index}]`, "\u6280\u672F CUT \u8D85\u51FA\u6240\u7ED1\u5B9A\u5BFC\u6F14\u955C\u5934", taskId);
      }
      for (const block of blocks.values()) {
        if (block.cut_forbidden && boundary === shot.end_seconds && block.start_seconds < boundary && boundary < block.end_seconds) {
          add(issues, "forbidden_cut", `brief.cut_plan[${index}]`, `\u53D9\u4E8B\u5207\u955C\u843D\u5728\u4E0D\u53EF\u5207\u8868\u6F14\u5757 ${block.block_id} \u5185\uFF1B\u6280\u672F\u8BB0\u8D26\u5206\u6BB5\u672C\u8EAB\u4E0D\u7B49\u4E8E\u5207\u955C`, taskId);
        }
      }
      const speakers = new Set(brief.coverage_plan.filter(
        (item) => item.start_seconds < boundary && item.end_seconds > cursor
      ).map((item) => item.audible_speaker).filter(Boolean));
      const expected = speakers.size === 1 ? [...speakers][0] : "";
      if (speakers.size > 1 || String(cut.audible_speaker || "") !== expected) {
        add(issues, "technical_cut_speaker", `brief.cut_plan[${index}]`, "\u6280\u672F CUT \u7684\u8BF4\u8BDD\u4EBA\u5FC5\u987B\u5339\u914D\u8986\u76D6\u533A\u95F4\u4E14\u81F3\u591A\u4E00\u4EBA", taskId);
      }
      segments.set(cut.director_shot_id || "", [...segments.get(cut.director_shot_id || "") ?? [], cut]);
    }
    cutIds.add(cut.cut_id);
    cursor = boundary;
  });
  if (cursor !== total) add(issues, "technical_cut_duration", "brief.cut_plan", "\u6280\u672F CUT \u65F6\u957F\u4E4B\u548C\u5FC5\u987B\u7B49\u4E8E\u603B\u65F6\u957F", taskId);
  if (cursor === total && brief.cut_plan.length && brief.cut_plan.every((cut) => integer(cut.duration, 1) !== null && Number(cut.duration) <= 30)) {
    let time = 0;
    const forbidden = /* @__PURE__ */ new Set();
    const protectedBlocks = [...blocks.values()].filter((block) => block.kind === "dialogue" || block.cut_forbidden);
    const source = brief.cut_plan.map((cut) => {
      time += Number(cut.duration);
      const inside = protectedBlocks.some((block) => Number(block.start_seconds) < time && time < Number(block.end_seconds));
      const adjacent = protectedBlocks.some((before) => Number(before.end_seconds) === time && protectedBlocks.some((after) => Number(after.start_seconds) === time && before.participants.some((participant) => after.participants.includes(participant))));
      if (inside || adjacent) forbidden.add(time);
      return { shot_id: cut.cut_id, duration_seconds: Number(cut.duration), audible_speaker: cut.audible_speaker || "" };
    });
    if (!planVideoUnitPartitions(source, 30, forbidden).length) {
      add(issues, "generation_partition_unavailable", "brief.cut_plan", "\u73B0\u6709\u6280\u672F\u8FB9\u754C\u65E0\u6CD5\u7EC4\u6210\u6BCF\u6761\u4E0D\u8D85\u8FC7 30 \u79D2\u3001\u5B8C\u6574\u4FDD\u7559\u5BF9\u767D\u53CA\u4E0D\u53EF\u4E2D\u65AD\u8868\u6F14\u4E14\u65E0\u4E0D\u8DB3 3 \u79D2\u5B64\u6BB5\u7684\u63D0\u793A\u8BCD\u3002\u76F8\u90BB\u7684\u4E0D\u53EF\u4E2D\u65AD\u8868\u6F14\u5757\u4E5F\u4E0D\u80FD\u5728\u4EA4\u754C\u5904\u62C6\u5F00\uFF1B\u8BF7\u5BFC\u6F14\u91CD\u65B0\u9009\u62E9\u5B89\u5168\u8FB9\u754C\u5E76\u68C0\u67E5\u5269\u4F59\u620F\uFF0C\u4E0D\u5F97\u5220\u51CF\u3001\u52A0\u901F\u6216\u586B\u5145\u8868\u6F14\u3002\u6574\u6BB5\u539F\u672C\u4E0D\u8DB3 3 \u79D2\u53EF\u72EC\u7ACB\u4EA4\u4ED8", taskId);
    }
  }
  for (const [shotId, shot] of shots) {
    const parts = segments.get(shotId) ?? [];
    const duration = shot.end_seconds - shot.start_seconds;
    if (!parts.length || parts.reduce((sum, part) => sum + Number(part.duration), 0) !== duration || parts.some((part, index) => part.segment_index !== index + 1 || part.segment_count !== parts.length)) {
      add(issues, "technical_cut_segments", "brief.cut_plan", `\u5BFC\u6F14\u955C\u5934 ${shotId} \u7684\u6280\u672F\u5206\u6BB5\u672A\u7CBE\u786E\u8986\u76D6\u6216\u7F16\u53F7\u4E0D\u4E00\u81F4`, taskId);
    }
  }
}

// electron/kanban/promptExport.ts
var import_node_crypto = __toESM(require("node:crypto"));

// electron/kanban/crewAcceptance.ts
var import_node_os = __toESM(require("node:os"));
var import_node_path = __toESM(require("node:path"));

// electron/jsonFile.ts
var import_node_fs = __toESM(require("node:fs"));
function readJsonFile(filePath) {
  return JSON.parse(import_node_fs.default.readFileSync(filePath, "utf8"));
}

// electron/kanban/crewAcceptance.ts
var DEFAULT_CREW_ACCEPTANCE_SETTINGS = {
  enabled: true
};
function resolveCrewAcceptanceSharedRoot(env = process.env) {
  let root = env.HERMES_HOME?.trim() || (process.platform === "win32" ? import_node_path.default.join(env.LOCALAPPDATA || import_node_path.default.join(import_node_os.default.homedir(), "AppData", "Local"), "hermes") : import_node_path.default.join(import_node_os.default.homedir(), ".hermes"));
  if (import_node_path.default.basename(import_node_path.default.dirname(root)) === "profiles") {
    root = import_node_path.default.dirname(import_node_path.default.dirname(root));
  }
  return root;
}
function crewAcceptanceSettingsPath(env = process.env) {
  return import_node_path.default.join(resolveCrewAcceptanceSharedRoot(env), "crew-acceptance.json");
}
function crewAcceptanceEnvOverride(env = process.env) {
  if (env.OXLYC_CREW_ACCEPTANCE_ENABLED === "0") return false;
  if (env.OXLYC_CREW_ACCEPTANCE_ENABLED === "1") return true;
  return null;
}
function normalizeCrewAcceptanceSettings(value) {
  const input = value && typeof value === "object" ? value : {};
  return { enabled: input.enabled !== false };
}
function readCrewAcceptanceSettings(env = process.env) {
  try {
    return normalizeCrewAcceptanceSettings(readJsonFile(crewAcceptanceSettingsPath(env)));
  } catch {
    return { ...DEFAULT_CREW_ACCEPTANCE_SETTINGS };
  }
}
function crewAcceptanceEnabled(env = process.env) {
  const override = crewAcceptanceEnvOverride(env);
  if (override !== null) return override;
  return readCrewAcceptanceSettings(env).enabled;
}

// electron/kanban/promptExport.ts
function sha256Text(value) {
  return import_node_crypto.default.createHash("sha256").update(value).digest("hex");
}
function parseUncheckedFinalPrompt(result) {
  const record5 = JSON.parse(result);
  if (!record5 || typeof record5 !== "object" || Array.isArray(record5)) return null;
  if (typeof record5.script_title !== "string" || typeof record5.first_actor !== "string") return null;
  if (record5.schema === "final-prompt/v1") {
    return typeof record5.prompt === "string" && record5.prompt.trim() ? record5 : null;
  }
  if (!["final-video-prompts/v2", "final-video-prompts/v3"].includes(record5.schema) || !record5.variants) return null;
  const variants = promptVariantKeys(record5.variants);
  const selected = selectedPromptVariant(record5);
  if (!variants.length || record5.schema === "final-video-prompts/v3" && !selected) return null;
  if (record5.target_duration_seconds !== void 0 && promptTargetDurationSeconds(record5.target_duration_seconds) === null) return null;
  for (const variant of variants) {
    const units = record5.variants[variant];
    if (!Array.isArray(units) || !units.length || units.some((unit) => !unit || typeof unit.prompt !== "string" || !unit.prompt.trim() || typeof unit.unit_id !== "string" || promptTargetDurationSeconds(unit.duration_seconds) === null || !Array.isArray(unit.shot_ids) || !unit.shot_ids.length || unit.shot_ids.some((id) => typeof id !== "string"))) return null;
  }
  return {
    ...record5,
    shots: Array.isArray(record5.shots) ? record5.shots : [],
    ...selected ? { target_duration_seconds: selected.targetDurationSeconds } : {},
    staging_assets: Array.isArray(record5.staging_assets) ? record5.staging_assets : [],
    delivery_warnings: Array.isArray(record5.delivery_warnings) ? record5.delivery_warnings.filter((value) => typeof value === "string") : []
  };
}

// electron/kanban/crewContractTypes.ts
var CREW_DEPARTMENTS = ["cinematographer", "gaffer", "production-designer"];
var VIDEO_FINAL_HANDOFF_DEPARTMENTS = ["cinematographer", "gaffer"];

// electron/kanban/crewContracts.ts
var HANDOFF_SCHEMAS = {
  cinematographer: "cinematography-handoff/v2",
  gaffer: "lighting-handoff/v2",
  "production-designer": "production-design-handoff/v2"
};
var TASK_KINDS = /* @__PURE__ */ new Set(["video_prompt", "image_generation", "image_edit", "asset_design"]);
var DEPARTMENTS = new Set(CREW_DEPARTMENTS);
function isRecord4(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function text4(value) {
  return typeof value === "string" ? value.trim() : "";
}
function report3(issues, code, path2, message, taskId) {
  issues.push({ code, path: path2, message, ...taskId ? { taskId } : {} });
}
function stringArray(value) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) return null;
  return value.map((item) => String(item).trim());
}
function handoffSchemaArray(value, expectedRoles) {
  const array = stringArray(value);
  if (array) return array;
  if (!isRecord4(value) || !sameStringSet(Object.keys(value), expectedRoles)) return null;
  const schemas = expectedRoles.map((role) => value[role]);
  if (schemas.some((schema) => typeof schema !== "string" || !schema.trim())) return null;
  return schemas.map((schema) => String(schema).trim());
}
function parseBareJsonObject2(value) {
  if (typeof value !== "string") return null;
  const source = value.trim();
  if (!source.startsWith("{") || !source.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(source);
    return isRecord4(parsed) ? normalizeCrewDelivery(parsed) : null;
  } catch {
    return null;
  }
}
function parseObjectLike(value) {
  if (isRecord4(value)) return value;
  return parseBareJsonObject2(value) ?? (typeof value === "string" ? parseLegacyStoredObject(value) : null);
}
function embeddedJsonRecords(source) {
  const records = [];
  const direct = parseBareJsonObject2(source);
  if (direct) records.push(direct);
  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') {
      quoted = true;
      continue;
    }
    if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const parsed = parseBareJsonObject2(source.slice(start, index + 1));
        if (parsed && !records.includes(parsed)) records.push(parsed);
        start = -1;
      }
    }
  }
  return records;
}
function findNestedRecord(value, predicate) {
  if (!isRecord4(value)) return null;
  if (predicate(value)) return value;
  for (const nested of Object.values(value)) {
    if (isRecord4(nested)) {
      const found = findNestedRecord(nested, predicate);
      if (found) return found;
    } else if (Array.isArray(nested)) {
      for (const item of nested) {
        const found = findNestedRecord(item, predicate);
        if (found) return found;
      }
    }
  }
  return null;
}
function briefRecord(task) {
  const raw = rawBriefRecord(task);
  if (!raw) return null;
  const brief = { ...raw };
  if (/^prompt_template_schema:\s*video-prompt-template\/v2\s*$/m.test(task.body || "")) brief.prompt_template_required = true;
  const isCreative = brief.creative_workflow === CREATIVE_WORKFLOW || creativeBody(task.body);
  if (hasDeliveryFirstPolicy(task.body) || isCreative || brief.delivery_policy === DELIVERY_FIRST) {
    return { ...brief, delivery_policy: DELIVERY_FIRST, ...isCreative ? { creative_workflow: CREATIVE_WORKFLOW } : {} };
  }
  delete brief.delivery_policy;
  return hasDeliveryFirstPolicy(task.body) && brief.task_kind === "video_prompt" ? { ...brief, delivery_policy: DELIVERY_FIRST } : brief;
}
function rawBriefRecord(task) {
  const isBrief = (value) => isRecord4(value) && (value.schema === "crew-brief/v3" || Array.isArray(value.cut_plan) && Boolean(value.prompt_plan));
  const parsed = parseObjectLike(task.result);
  let result = parsed;
  try {
    if (parsed) result = normalizeCrewDelivery(parsed);
  } catch {
    return null;
  }
  if (result?.schema === "director-plan/v1") {
    if (isRecord4(result.brief) && isBrief(result.brief)) return { schema: "crew-brief/v3", ...result.brief };
    if (Array.isArray(result.cut_plan)) return { schema: "crew-brief/v3", ...result };
  }
  if (isBrief(result)) return result;
  if (isBrief(task.crew_brief)) return task.crew_brief;
  const trustedMetadataBrief = taskMetadata(task).crew_brief;
  if (isBrief(trustedMetadataBrief)) return trustedMetadataBrief;
  const body = String(task.body || "");
  for (const candidate of embeddedJsonRecords(body)) {
    const found = findNestedRecord(candidate, (record5) => record5.schema === "crew-brief/v3");
    if (found) return found;
  }
  return null;
}
function assetReferenceManifestRecord(task) {
  const metadata = taskMetadata(task);
  if (isRecord4(metadata.asset_reference_manifest) && metadata.asset_reference_manifest.schema === "asset-reference-manifest/v1") {
    return metadata.asset_reference_manifest;
  }
  const result = parseObjectLike(task.result);
  if (result) {
    const brief = result.schema === "director-plan/v1" && isRecord4(result.brief) ? result.brief : result;
    const briefManifest = brief.asset_reference_manifest;
    if (Array.isArray(briefManifest)) {
      return { schema: "asset-reference-manifest/v1", assets: briefManifest };
    }
    if (isRecord4(briefManifest) && briefManifest.schema === "asset-reference-manifest/v1") {
      return briefManifest;
    }
    const found = findNestedRecord(result, (record5) => record5.schema === "asset-reference-manifest/v1");
    if (found) return found;
  }
  const body = String(task.body || "");
  for (const candidate of embeddedJsonRecords(body)) {
    const found = findNestedRecord(candidate, (record5) => record5.schema === "asset-reference-manifest/v1");
    if (found) return found;
  }
  if (/asset-reference-manifest\/v1/u.test(body)) {
    const assets = body.split(/\r?\n/u).flatMap((line) => {
      const match = line.trim().match(
        /^-\s*asset_id:\s*([^|]+?)\s*\|\s*name:\s*([^|]+?)\s*\|\s*reference_tag:\s*([^|]+?)\s*\|\s*asset_type:\s*(character|scene|prop|staging)\s*\|\s*shot_ids:\s*\[([^\]]+)\]\s*$/u
      );
      if (!match) return [];
      return [{
        asset_id: match[1].trim(),
        name: match[2].trim(),
        reference_tag: match[3].trim(),
        asset_type: match[4],
        shot_ids: match[5].split(",").map((value) => value.trim()).filter(Boolean)
      }];
    });
    if (assets.length > 0) return { schema: "asset-reference-manifest/v1", assets };
  }
  return null;
}
function normalizeAssetReferenceManifest(task, brief, issues) {
  const manifest = assetReferenceManifestRecord(task);
  if (!manifest) {
    if (brief.creative_workflow === CREATIVE_WORKFLOW) return [];
    report3(
      issues,
      "asset_reference_manifest",
      "finalTask.body.asset_reference_manifest",
      "\u89C6\u9891\u6700\u7EC8\u4EFB\u52A1\u5FC5\u987B\u5305\u542B asset-reference-manifest/v1\uFF1B\u7A33\u5B9A @\u6807\u7B7E\u5728\u8D44\u4EA7\u89C4\u5212\u9636\u6BB5\u786E\u5B9A",
      task.id
    );
    return null;
  }
  if (!Array.isArray(manifest.assets) || manifest.assets.length === 0) {
    if (brief.creative_workflow === CREATIVE_WORKFLOW && Array.isArray(manifest.assets)) return [];
    report3(issues, "asset_reference_assets", "finalTask.body.asset_reference_manifest.assets", "\u8D44\u4EA7\u5F15\u7528\u6E05\u5355\u5FC5\u987B\u5305\u542B\u81F3\u5C11\u4E00\u4E2A\u8D44\u4EA7", task.id);
    return null;
  }
  const shotIds = new Set(brief.cut_plan.map((cut) => cut.cut_id));
  const assetIds = /* @__PURE__ */ new Set();
  const tags = /* @__PURE__ */ new Set();
  const coveredShots = /* @__PURE__ */ new Set();
  const assets = [];
  manifest.assets.forEach((raw, index) => {
    const path2 = `finalTask.body.asset_reference_manifest.assets[${index}]`;
    if (!isRecord4(raw)) {
      report3(issues, "asset_reference_entry", path2, "\u8D44\u4EA7\u5F15\u7528\u9879\u5FC5\u987B\u662F\u5BF9\u8C61", task.id);
      return;
    }
    const assetId = text4(raw.asset_id);
    const name = text4(raw.name);
    const referenceTag = text4(raw.reference_tag);
    const assetType = text4(raw.asset_type);
    const activeShotIds = stringArray(raw.shot_ids);
    if (!assetId || !name || !isAssetReferenceTag(referenceTag) || !(/* @__PURE__ */ new Set(["character", "scene", "prop", "staging"])).has(assetType) || !activeShotIds?.length) {
      report3(
        issues,
        "asset_reference_entry",
        path2,
        "\u6BCF\u9879\u5FC5\u987B\u5305\u542B asset_id\u3001name\u3001\u5408\u6CD5 reference_tag\u3001asset_type(character|scene|prop|staging) \u548C\u975E\u7A7A shot_ids",
        task.id
      );
      return;
    }
    if (referenceTag !== `@${name}`) {
      report3(
        issues,
        "asset_reference_name_mismatch",
        `${path2}.reference_tag`,
        `reference_tag \u5FC5\u987B\u7CBE\u786E\u7B49\u4E8E\u753B\u5E03\u8D44\u4EA7\u540D\u79F0 @${name}\uFF1B\u4E0D\u5F97\u4F7F\u7528\u5185\u90E8\u673A\u5668\u952E`,
        task.id
      );
      return;
    }
    if (assetIds.has(assetId) || tags.has(referenceTag)) {
      report3(issues, "asset_reference_duplicate", path2, "asset_id \u4E0E reference_tag \u5728\u5F53\u524D\u9879\u76EE\u6E05\u5355\u4E2D\u5FC5\u987B\u552F\u4E00", task.id);
      return;
    }
    const unknownShots = activeShotIds.filter((shotId) => !shotIds.has(shotId));
    if (unknownShots.length > 0) {
      report3(issues, "asset_reference_shots", `${path2}.shot_ids`, `\u5F15\u7528\u4E86 brief \u4E2D\u4E0D\u5B58\u5728\u7684\u955C\u5934\uFF1A${unknownShots.join("\u3001")}`, task.id);
      return;
    }
    assetIds.add(assetId);
    tags.add(referenceTag);
    activeShotIds.forEach((shotId) => coveredShots.add(shotId));
    assets.push({
      asset_id: assetId,
      name,
      reference_tag: referenceTag,
      asset_type: assetType,
      shot_ids: activeShotIds
    });
  });
  const uncovered = [...shotIds].filter((shotId) => !coveredShots.has(shotId));
  if (uncovered.length > 0) {
    report3(
      issues,
      "asset_reference_shot_coverage",
      "finalTask.body.asset_reference_manifest.assets",
      `\u6BCF\u4E2A\u955C\u5934\u5FC5\u987B\u5728\u8D44\u4EA7\u89C4\u5212\u9636\u6BB5\u7ED1\u5B9A\u81F3\u5C11\u4E00\u4E2A\u7F8E\u672F\u8D44\u4EA7\uFF1B\u672A\u8986\u76D6\uFF1A${uncovered.join("\u3001")}`,
      task.id
    );
  }
  return assets.length === manifest.assets.length && (uncovered.length === 0 || brief.delivery_policy === DELIVERY_FIRST) ? assets : null;
}
function normalizeBrief(record5) {
  if (record5.schema !== "crew-brief/v3" && !(Array.isArray(record5.cut_plan) && Boolean(record5.prompt_plan))) return null;
  const isCreative = record5.creative_workflow === CREATIVE_WORKFLOW;
  const deliveryFirst = (record5.delivery_policy === DELIVERY_FIRST || isCreative) && (record5.task_kind === "video_prompt" || record5.task_kind === void 0);
  if (deliveryFirst) record5 = { performance_blocks: [], coverage_plan: [], director_shot_plan: [], lighting_beats: [], task_kind: "video_prompt", format_mode: "controlled_multi_shot_sequence", required_departments: ["gaffer", "cinematographer", "production-designer"], ...record5, schema: "crew-brief/v3" };
  const taskKind = text4(record5.task_kind);
  const formatMode = text4(record5.format_mode);
  const departments = stringArray(record5.required_departments);
  if (!TASK_KINDS.has(taskKind) || !departments) return null;
  if (!(/* @__PURE__ */ new Set(["single_continuous_take", "controlled_multi_shot_sequence", "still_image", "asset_spec"])).has(formatMode)) {
    return null;
  }
  if (departments.some((department) => !DEPARTMENTS.has(department))) return null;
  if (!Array.isArray(record5.cut_plan)) return null;
  const cuts = record5.cut_plan.map((item) => {
    if (!isRecord4(item)) return null;
    return {
      ...dpFinalTiming(record5) ? item : {},
      cut_id: text4(item.cut_id),
      duration: normalizeCrewSeconds(item.duration),
      audible_speaker: text4(item.audible_speaker),
      ...Array.isArray(item.audible_speakers) ? { audible_speakers: item.audible_speakers } : {},
      ...item.director_shot_id !== void 0 ? { director_shot_id: text4(item.director_shot_id) } : {},
      ...item.segment_index !== void 0 ? { segment_index: normalizeDirectorNumeric(item.segment_index) } : {},
      ...item.segment_count !== void 0 ? { segment_count: normalizeDirectorNumeric(item.segment_count) } : {}
    };
  });
  if (cuts.some((cut) => !cut)) return null;
  const base = {
    ...record5.target_duration_seconds !== void 0 ? { target_duration_seconds: record5.target_duration_seconds } : {},
    ...record5.prompt_template !== void 0 ? { prompt_template: record5.prompt_template } : {},
    ...record5.prompt_template_required === true ? { prompt_template_required: true } : {},
    ...dpFinalTiming(record5) ? { timing_owner: String(record5.timing_owner) } : {},
    ...record5.creative_workflow === CREATIVE_WORKFLOW ? { creative_workflow: CREATIVE_WORKFLOW, prompt_plan: record5.prompt_plan } : {},
    ...deliveryFirst ? {
      delivery_policy: DELIVERY_FIRST,
      ...record5.blocking_plan ? { blocking_plan: record5.blocking_plan } : {},
      ...record5.audio_only_speakers !== void 0 ? { audio_only_speakers: record5.audio_only_speakers } : {}
    } : {},
    brief_id: text4(record5.brief_id),
    brief_hash: text4(record5.brief_hash),
    task_kind: taskKind,
    format_mode: formatMode,
    total_duration: normalizeDirectorNumeric(record5.total_duration, true) ?? cuts.reduce((sum, cut) => sum + (typeof cut?.duration === "number" ? cut.duration : crewDurationSeconds(cut?.duration) ?? 0), 0),
    ...typeof record5.performance_required === "boolean" ? { performance_required: record5.performance_required } : {},
    required_departments: departments,
    cut_plan: cuts
  };
  const directorPlan = taskKind === "video_prompt" ? normalizeDirectorBriefV3Parts(record5) : [record5.performance_blocks, record5.coverage_plan, record5.director_shot_plan].every(
    (value) => value === void 0 || Array.isArray(value) && value.length === 0
  ) ? { performance_blocks: [], coverage_plan: [], director_shot_plan: [], lighting_beats: [] } : null;
  return directorPlan ? { schema: "crew-brief/v3", ...base, ...directorPlan } : null;
}
function hasStage(task, metadata, stage) {
  if (task.stage === stage || metadata.stage === stage) return true;
  if (isRecord4(metadata.crew_brief) && metadata.crew_brief.stage === stage) return true;
  const body = String(task.body || "");
  const stageLine = new RegExp(
    `^\\s*stage:\\s*["']?${stage}["']?\\s*(?:[\uFF08(][^\\r\\n]*[\uFF09)]\\s*)?(?:(?:#|//)[^\\r\\n]*)?$`,
    "m"
  );
  if (stageLine.test(body)) return true;
  const parenthesizedStage = new RegExp(
    `[\uFF08(]\\s*stage:\\s*["']?${stage}["']?\\s*[\uFF09)]`,
    "m"
  );
  if (parenthesizedStage.test(body)) return true;
  return embeddedJsonRecords(body).some(
    (candidate) => Boolean(findNestedRecord(candidate, (record5) => record5.stage === stage))
  );
}
function hasFinalStage(task, metadata) {
  return hasStage(task, metadata, "final_synthesis");
}
function isCrewFinalSynthesisTask(task) {
  return hasFinalStage(task, taskMetadata(task));
}
function taskMetadata(task) {
  const candidates = [task.metadata, task.completion_metadata, task.latest_run?.metadata];
  if (task.runs?.length) candidates.push(task.runs[task.runs.length - 1]?.metadata);
  for (const candidate of candidates) {
    const parsed = parseObjectLike(candidate);
    if (parsed) return parsed;
  }
  return {};
}
function canonicalBriefForFinalTask(finalTask, metadata, tasksById) {
  const rootTaskId = text4(metadata.root_task_id ?? metadata.brief_id);
  const root = rootTaskId ? tasksById.get(rootTaskId) : void 0;
  if (root) {
    const rawRootBrief = briefRecord(root);
    return rawRootBrief ? normalizeBrief(rawRootBrief) : null;
  }
  const rawFinalBrief = briefRecord(finalTask);
  return rawFinalBrief ? normalizeBrief(rawFinalBrief) : null;
}
function parentIdsFor(task, links, issues, pathPrefix = "finalTask") {
  const declaredValue = task.parents ?? task.parent_ids;
  const declared = declaredValue == null ? null : stringArray(declaredValue);
  if (declaredValue != null && !declared) {
    report3(issues, "parent_links_invalid", `${pathPrefix}.parents`, "parents \u5FC5\u987B\u662F\u975E\u7A7A task id \u6570\u7EC4", task.id);
  }
  const linked = links.filter((link) => text4(link.child_id ?? link.childId) === task.id).map((link) => text4(link.parent_id ?? link.parentId)).filter(Boolean);
  if (declared && linked.length > 0 && !sameStringSet(declared, linked)) {
    report3(issues, "parent_links_mismatch", "links", `${pathPrefix} \u7684 parents \u4E0E task_links \u4E0D\u4E00\u81F4`, task.id);
  }
  const selected = declared ?? linked;
  if (new Set(selected).size !== selected.length) {
    report3(issues, "parent_links_duplicate", "links", "\u6700\u7EC8\u4EFB\u52A1\u5B58\u5728\u91CD\u590D parent link", task.id);
  }
  return [...new Set(selected)];
}
function sameStringSet(left, right) {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  return leftSet.size === rightSet.size && leftSet.size === left.length && [...leftSet].every((item) => rightSet.has(item));
}
function validateBrief(brief, issues, finalTaskId) {
  if (!brief.brief_id) {
    report3(issues, "brief_id", "brief.brief_id", "brief_id \u4E0D\u5F97\u4E3A\u7A7A", finalTaskId);
  }
  if (brief.brief_hash !== `brief-v1:${brief.brief_id}`) {
    report3(issues, "brief_hash", "brief.brief_hash", "brief_hash \u5FC5\u987B\u7B49\u4E8E brief-v1:<root task id>", finalTaskId);
  }
  if (new Set(brief.required_departments).size !== brief.required_departments.length) {
    report3(
      issues,
      "required_departments_duplicate",
      "brief.required_departments",
      "required_departments \u4E0D\u5F97\u91CD\u590D",
      finalTaskId
    );
  }
  if (brief.creative_workflow === CREATIVE_WORKFLOW && brief.task_kind === "video_prompt") {
    validateCreativePlan(brief, issues, finalTaskId);
    return;
  }
  if (brief.task_kind === "video_prompt") {
    if (brief.delivery_policy === DELIVERY_FIRST) {
      const professional = [];
      validateDirectorBriefV3(brief, professional, finalTaskId);
      const required2 = /* @__PURE__ */ new Set([
        "performance_block",
        "performance_kind",
        "performance_dialogue",
        "performance_speaker",
        "performance_observable_behavior",
        "forbidden_cut",
        "generation_partition_unavailable"
      ]);
      issues.push(
        ...professional.filter((issue2) => required2.has(issue2.code)),
        ...asDeliveryWarnings(professional.filter((issue2) => !required2.has(issue2.code)))
      );
      const actors = blockingParticipants(brief, issues, finalTaskId);
      if (brief.blocking_plan || actors.length || brief.performance_required && !brief.performance_blocks.length) {
        const plan = parseActorBlocking(brief.blocking_plan, brief.cut_plan, issues, finalTaskId);
        const present = new Set(plan?.scenes.flatMap((scene) => scene.actors.map((actor) => actor.actor)));
        const missing = actors.filter((actor) => !present.has(actor));
        if (plan && missing.length) report3(
          issues,
          "actor_blocking",
          "brief.blocking_plan.scenes",
          `\u7AD9\u4F4D\u8868\u7F3A\u5C11\u5B9E\u9645\u5728\u573A\u4EBA\u7269\uFF1A${missing.join("\u3001")}\u3002\u8BF7\u5728\u6240\u5C5E\u573A\u666F actors \u4E2D\u8865\u5145 actor\u3001position\u3001facing\u3001gaze\uFF1B\u7EAF\u65C1\u767D\u65E0\u9700\u7AD9\u4F4D\u3002`,
          finalTaskId
        );
      }
      for (const speaker of new Set(brief.cut_plan.map((cut) => cut.audible_speaker).filter(Boolean))) {
        if (!brief.performance_blocks.some((block) => block.kind === "dialogue" && block.audible_speaker === speaker && block.text?.trim())) {
          report3(issues, "performance_dialogue", "brief.performance_blocks", `\u987B\u4FDD\u7559 ${speaker} \u7684\u5BF9\u767D\u539F\u6587\uFF0C\u624D\u80FD\u6838\u5BF9\u6700\u7EC8\u58F0\u97F3`, finalTaskId);
        }
      }
    } else validateDirectorBriefV3(brief, issues, finalTaskId);
    if (!(/* @__PURE__ */ new Set(["single_continuous_take", "controlled_multi_shot_sequence"])).has(brief.format_mode)) {
      report3(
        issues,
        "brief_format_mode",
        "brief.format_mode",
        "\u89C6\u9891 format_mode \u5FC5\u987B\u662F\u5355\u955C\u5934\u6216\u53D7\u63A7\u591A\u955C\u5934",
        finalTaskId
      );
    }
    if (!sameStringSet(brief.required_departments, CREW_DEPARTMENTS) && !sameStringSet(brief.required_departments, VIDEO_FINAL_HANDOFF_DEPARTMENTS)) {
      report3(
        issues,
        "video_required_departments",
        "brief.required_departments",
        "\u89C6\u9891 required_departments \u5FC5\u987B\u662F\u6700\u7EC8\u4EA4\u63A5\u7684\u6444\u5F71\u4E0E\u706F\u5149\uFF0C\u6216\u5305\u542B\u5E76\u884C\u753B\u5E03\u7F8E\u672F",
        finalTaskId
      );
    }
    if (brief.cut_plan.length === 0) {
      report3(issues, "brief_cuts_empty", "brief.cut_plan", "\u89C6\u9891 brief \u81F3\u5C11\u9700\u8981\u4E00\u4E2A CUT", finalTaskId);
      return;
    }
    const ids = brief.cut_plan.map((cut) => cut.cut_id);
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
      report3(issues, "brief_cut_ids", "brief.cut_plan", "\u89C6\u9891 CUT id \u5FC5\u987B\u975E\u7A7A\u4E14\u552F\u4E00", finalTaskId);
    }
    const total = crewDurationSeconds(brief.total_duration);
    const cutDurations = brief.cut_plan.map((cut) => crewDurationSeconds(cut.duration));
    if (total === null || cutDurations.some((duration) => duration === null)) {
      report3(issues, "brief_duration", "brief.cut_plan", "\u89C6\u9891\u603B\u65F6\u957F\u4E0E\u6BCF\u6BB5 CUT \u65F6\u957F\u5FC5\u987B\u53EF\u89E3\u6790", finalTaskId);
    } else {
      if (cutDurations.some((duration) => !Number.isInteger(duration) || duration < 1 || duration > 30)) {
        report3(issues, "brief_cut_duration_limit", "brief.cut_plan", "\u6BCF\u4E2A\u539F\u5B50 CUT \u5FC5\u987B\u4E3A 1\u201330 \u79D2\u6574\u6570", finalTaskId);
      }
      const sum = cutDurations.reduce((value, duration) => value + duration, 0);
      if (Math.abs(sum - total) >= 1e-6) {
        report3(
          issues,
          "brief_duration_sum",
          "brief.cut_plan",
          `CUT \u5408\u8BA1 ${sum} \u79D2\uFF0Cbrief.total_duration \u4E3A ${total} \u79D2\uFF0C\u76F8\u5DEE ${sum - total} \u79D2\uFF1B\u6309\u771F\u5B9E\u5267\u60C5\u8282\u62CD\u6821\u51C6\uFF0C\u4E0D\u5F97\u4E3A\u51D1\u6570\u5220\u51CF\u6216\u586B\u5145\u8868\u6F14`,
          finalTaskId
        );
      }
    }
  } else {
    const expectedFormatMode = brief.task_kind === "asset_design" ? "asset_spec" : "still_image";
    if (brief.format_mode !== expectedFormatMode) {
      report3(
        issues,
        "brief_format_mode",
        "brief.format_mode",
        `${brief.task_kind} \u7684 format_mode \u5FC5\u987B\u662F ${expectedFormatMode}`,
        finalTaskId
      );
    }
    if (brief.required_departments.length === 0) {
      report3(
        issues,
        "image_required_departments",
        "brief.required_departments",
        "\u56FE\u50CF/\u8D44\u4EA7\u4EFB\u52A1\u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u771F\u5B9E\u76F8\u5173\u90E8\u95E8",
        finalTaskId
      );
    }
    if (brief.task_kind === "asset_design" && !sameStringSet(brief.required_departments, ["production-designer"])) {
      report3(
        issues,
        "asset_required_departments",
        "brief.required_departments",
        "asset_design \u5FC5\u987B\u4E14\u53EA\u80FD\u6D3E production-designer",
        finalTaskId
      );
    }
    if (brief.task_kind === "image_generation" && !sameStringSet(brief.required_departments, ["production-designer"]) && !sameStringSet(brief.required_departments, CREW_DEPARTMENTS)) {
      report3(
        issues,
        "image_generation_departments",
        "brief.required_departments",
        "\u8D44\u4EA7\u751F\u56FE\u53EA\u6D3E\u7F8E\u672F\uFF0C\u7535\u5F71\u6210\u7247\u9759\u5E27\u5FC5\u987B\u6D3E\u6444\u5F71\u3001\u706F\u5149\u3001\u7F8E\u672F",
        finalTaskId
      );
    }
    if (brief.cut_plan.length !== 0 || text4(brief.total_duration)) {
      report3(
        issues,
        "still_timeline",
        "brief.cut_plan",
        "\u56FE\u50CF/\u8D44\u4EA7 brief \u7684 cut_plan \u4E0E total_duration \u5FC5\u987B\u4E3A\u7A7A",
        finalTaskId
      );
    }
  }
}
function sameBrief(left, right) {
  if (left.schema !== right.schema || left.brief_id !== right.brief_id || left.brief_hash !== right.brief_hash || left.task_kind !== right.task_kind || left.format_mode !== right.format_mode || left.performance_required !== right.performance_required || !sameStringSet(left.required_departments, right.required_departments) || left.cut_plan.length !== right.cut_plan.length) {
    return false;
  }
  const durationEqual = left.task_kind === "video_prompt" ? crewDurationSeconds(left.total_duration) === crewDurationSeconds(right.total_duration) : text4(left.total_duration) === text4(right.total_duration);
  return durationEqual && left.cut_plan.every(
    (cut, index) => cut.cut_id === right.cut_plan[index]?.cut_id && crewDurationSeconds(cut.duration) === crewDurationSeconds(right.cut_plan[index]?.duration) && String(cut.audible_speaker || "").trim() === String(right.cut_plan[index]?.audible_speaker || "").trim()
  ) && (JSON.stringify(left.blocking_plan) === JSON.stringify(right.blocking_plan) && JSON.stringify(left.performance_blocks) === JSON.stringify(right.performance_blocks) && JSON.stringify(left.coverage_plan) === JSON.stringify(right.coverage_plan) && JSON.stringify(left.director_shot_plan) === JSON.stringify(right.director_shot_plan));
}
function validateRootTask(brief, tasksById, issues) {
  const root = tasksById.get(brief.brief_id);
  if (!root) {
    report3(issues, "root_task_missing", "brief.brief_id", "brief_id \u5BF9\u5E94\u7684\u771F\u5B9E\u6839\u5361\u4E0D\u5B58\u5728", brief.brief_id);
    return null;
  }
  if (text4(root.assignee) !== "film-director") {
    report3(issues, "root_assignee", "rootTask.assignee", "\u6839\u5361 assignee \u5FC5\u987B\u662F film-director", root.id);
  }
  if (!(/* @__PURE__ */ new Set(["done", "archived"])).has(text4(root.status).toLowerCase())) {
    report3(issues, "root_status", "rootTask.status", "\u6839\u5361\u5FC5\u987B\u5DF2\u5B8C\u6210", root.id);
  }
  const metadata = completionEvidence(root, "film-director", issues) ?? {};
  if (!hasStage(root, metadata, "root_orchestration") && !hasStage(root, metadata, "director_revision")) {
    report3(issues, "root_stage", "rootTask.body", "\u6839\u5361 stage \u5FC5\u987B\u662F root_orchestration \u6216 director_revision", root.id);
  }
  const rawRootBrief = briefRecord(root);
  const rootBrief = rawRootBrief ? normalizeBrief(rawRootBrief) : null;
  if (!rootBrief || !sameBrief(rootBrief, brief)) {
    report3(issues, "root_brief_mismatch", "rootTask.result", "\u6839\u5361\u5FC5\u987B\u4FDD\u5B58\u4E0E\u6700\u7EC8\u4EFB\u52A1\u6807\u8BC6\u4E00\u81F4\u7684 crew-brief/v3", root.id);
  }
  const expectedMetadata = [
    ["root_task_id", brief.brief_id],
    ["brief_id", brief.brief_id],
    ["brief_hash", brief.brief_hash],
    ["task_kind", brief.task_kind]
  ];
  for (const [field2, wanted] of expectedMetadata) {
    if (metadata[field2] !== wanted) {
      report3(
        issues,
        `root_metadata_${field2}`,
        `rootTask.runs[-1].metadata.${field2}`,
        `${field2} \u5FC5\u987B\u4E0E brief \u4E00\u81F4`,
        root.id
      );
    }
  }
  return { task: root, metadata };
}
function decodedMarker(value) {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return "";
  }
}
function userCrewRevisionDescriptor(body) {
  if (typeof body !== "string") return null;
  const marker = body.match(
    /^crew-user-rework\/v1\s+project_id=([^\s]+)\s+source_task_id=([^\s]+)\s+source_result_hash=([^\s]+)\s*$/m
  );
  const requestLine = body.match(/^revision_request_json:\s*(\{.*\})\s*$/m);
  if (!marker || !requestLine) return null;
  let request = null;
  try {
    const parsed = JSON.parse(requestLine[1]);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) request = parsed;
  } catch {
    request = null;
  }
  if (!request) return null;
  const originRole = text4(request.origin_role);
  return {
    projectId: decodedMarker(marker[1]),
    sourceTaskId: decodedMarker(marker[2]),
    sourceResultHash: decodedMarker(marker[3]),
    originRole,
    request
  };
}
function projectIdFromTask(task) {
  const direct = text4(task.project_id);
  if (direct) return direct;
  const session = text4(task.session_id);
  const sessionProject = session.match(/^oxlyc:role:(.+?):[^:]+:(?:creation|generation):/)?.[1];
  if (sessionProject) return sessionProject.trim();
  const revisionProject = String(task.body || "").match(/^crew-user-rework\/v1\s+project_id=([^\s]+)/m)?.[1];
  return revisionProject ? decodedMarker(revisionProject) : "";
}
var MAX_USER_REVISION_DEPTH = 32;
function inheritedRevisionBrief(source, tasksById, projectId2, issues) {
  let current = source;
  let latestBlocking;
  const visited = /* @__PURE__ */ new Set();
  for (let depth = 0; current && depth < MAX_USER_REVISION_DEPTH; depth += 1) {
    if (visited.has(current.id)) {
      report3(issues, "revision_source_cycle", "sourceTask.source_task_id", "\u7528\u6237\u4FEE\u8BA2\u6765\u6E90\u94FE\u5B58\u5728\u5FAA\u73AF", current.id);
      return null;
    }
    visited.add(current.id);
    const revision = userCrewRevisionDescriptor(current.body);
    if (!revision) {
      const brief = canonicalBriefForFinalTask(current, taskMetadata(current), tasksById);
      return brief?.delivery_policy === DELIVERY_FIRST && latestBlocking ? { ...brief, blocking_plan: latestBlocking } : brief;
    }
    if (!latestBlocking) {
      const result = parseBareJsonObject2(current.result);
      if (result?.delivery_policy === DELIVERY_FIRST && result.blocking_plan) latestBlocking = result.blocking_plan;
    }
    if (revision.projectId !== projectId2) {
      report3(issues, "revision_project", "sourceTask.project_id", "\u7528\u6237\u4FEE\u8BA2\u6765\u6E90\u94FE\u4E0D\u80FD\u8DE8\u9879\u76EE", current.id);
      return null;
    }
    const parentIds = parentIdsFor(current, [], issues, "sourceTask");
    if (!sameStringSet(parentIds, [revision.sourceTaskId])) {
      report3(issues, "revision_source_parent", "sourceTask.parents", "\u4FEE\u8BA2\u6765\u6E90\u94FE\u5FC5\u987B\u4E14\u53EA\u80FD\u4F9D\u8D56\u4E0A\u4E00\u7248\u6700\u7EC8\u4EFB\u52A1", current.id);
      return null;
    }
    const previous = tasksById.get(revision.sourceTaskId);
    if (!previous) {
      report3(issues, "revision_source_missing", "sourceTask.source_task_id", "\u4FEE\u8BA2\u6765\u6E90\u94FE\u4E2D\u7684\u4E0A\u4E00\u7248\u6700\u7EC8\u4EFB\u52A1\u4E0D\u5B58\u5728", revision.sourceTaskId);
      return null;
    }
    if (text4(previous.assignee) !== creativeFinalAssignee(previous.body) || !isCrewFinalSynthesisTask(previous)) {
      report3(issues, "revision_source_kind", "sourceTask", "\u4FEE\u8BA2\u6765\u6E90\u94FE\u5FC5\u987B\u7531\u5BFC\u6F14\u6700\u7EC8\u5408\u6210\u5361\u7EC4\u6210", previous.id);
      return null;
    }
    if (sha256Text(String(previous.result || "")) !== revision.sourceResultHash) {
      report3(issues, "revision_source_hash", "sourceTask.source_result_hash", "\u4FEE\u8BA2\u6765\u6E90\u94FE\u4E2D\u7684\u7ED3\u679C\u54C8\u5E0C\u4E0D\u5339\u914D", previous.id);
      return null;
    }
    const previousProjectId = projectIdFromTask(previous);
    if (previousProjectId && previousProjectId !== projectId2) {
      report3(issues, "revision_project", "sourceTask.project_id", "\u7528\u6237\u4FEE\u8BA2\u6765\u6E90\u94FE\u4E0D\u80FD\u8DE8\u9879\u76EE", previous.id);
      return null;
    }
    current = previous;
  }
  if (current) {
    report3(issues, "revision_source_depth", "sourceTask.source_task_id", "\u7528\u6237\u4FEE\u8BA2\u6765\u6E90\u94FE\u8D85\u8FC7\u5B89\u5168\u6DF1\u5EA6", current.id);
  }
  return null;
}
function inheritedRevisionAssetManifestTask(source, tasksById, projectId2) {
  let current = source;
  const visited = /* @__PURE__ */ new Set();
  for (let depth = 0; current && depth < MAX_USER_REVISION_DEPTH; depth += 1) {
    if (visited.has(current.id)) return null;
    visited.add(current.id);
    const rootTaskId = text4(taskMetadata(current).root_task_id);
    const root = rootTaskId ? tasksById.get(rootTaskId) : void 0;
    if (root && assetReferenceManifestRecord(root)) return root;
    if (assetReferenceManifestRecord(current)) return current;
    const revision = userCrewRevisionDescriptor(current.body);
    if (!revision || revision.projectId !== projectId2) return null;
    current = tasksById.get(revision.sourceTaskId);
  }
  return null;
}
function validateUserCrewRevisionFinalTask(finalTask, tasksById, descriptor) {
  const issues = [];
  const metadata = completionEvidence(finalTask, "film-director", issues) ?? {};
  const supportedRoles = /* @__PURE__ */ new Set(["cinematographer", "gaffer", "screenwriter", "production-designer"]);
  if (!hasFinalStage(finalTask, metadata)) {
    report3(issues, "final_stage", "finalTask.body", "\u7528\u6237\u4FEE\u8BA2\u6700\u7EC8\u4EFB\u52A1 stage \u5FC5\u987B\u662F final_synthesis", finalTask.id);
  }
  if (text4(finalTask.assignee) !== "film-director") {
    report3(issues, "final_assignee", "finalTask.assignee", "\u7528\u6237\u4FEE\u8BA2\u6700\u7EC8\u4EFB\u52A1 assignee \u5FC5\u987B\u662F film-director", finalTask.id);
  }
  if (text4(finalTask.created_by) !== "oxlyc-user-revision-coordinator") {
    report3(issues, "revision_creator", "finalTask.created_by", "\u7528\u6237\u4FEE\u8BA2\u5361\u5FC5\u987B\u7531 Dopi \u534F\u8C03\u5668\u521B\u5EFA", finalTask.id);
  }
  if (!(/* @__PURE__ */ new Set(["done", "archived"])).has(text4(finalTask.status).toLowerCase())) {
    report3(issues, "final_status", "finalTask.status", "\u7528\u6237\u4FEE\u8BA2\u6700\u7EC8\u4EFB\u52A1\u5FC5\u987B\u5DF2\u5B8C\u6210", finalTask.id);
  }
  if (!descriptor.projectId || !descriptor.sourceTaskId || !descriptor.sourceResultHash) {
    report3(issues, "revision_marker", "finalTask.body", "\u7528\u6237\u4FEE\u8BA2\u6765\u6E90\u6807\u8BB0\u4E0D\u5B8C\u6574", finalTask.id);
  }
  if (!supportedRoles.has(descriptor.originRole)) {
    report3(issues, "revision_origin_role", "revision_request.origin_role", "\u7528\u6237\u4FEE\u8BA2\u6765\u6E90\u89D2\u8272\u4E0D\u53D7\u652F\u6301", finalTask.id);
  }
  if (descriptor.request.schema !== "crew-user-rework-request/v1" || descriptor.request.origin_work_completed !== true || descriptor.request.redispatch_origin_role !== "forbidden" || !text4(descriptor.request.request_id) || !text4(descriptor.request.message_id) || !text4(descriptor.request.user_request) || !text4(descriptor.request.department_proposal)) {
    report3(issues, "revision_request", "revision_request_json", "\u7528\u6237\u4FEE\u8BA2\u4EA4\u63A5\u8BB0\u5F55\u4E0D\u5B8C\u6574", finalTask.id);
  }
  const parentTaskIds = parentIdsFor(finalTask, [], issues);
  if (!sameStringSet(parentTaskIds, [descriptor.sourceTaskId])) {
    report3(issues, "revision_parent", "finalTask.parents", "\u7528\u6237\u4FEE\u8BA2\u5361\u5FC5\u987B\u4E14\u53EA\u80FD\u4F9D\u8D56\u539F\u6700\u7EC8\u4EFB\u52A1", finalTask.id);
  }
  if (descriptor.sourceTaskId === finalTask.id) {
    report3(issues, "revision_self_reference", "source_task_id", "\u7528\u6237\u4FEE\u8BA2\u5361\u4E0D\u80FD\u5F15\u7528\u81EA\u8EAB", finalTask.id);
  }
  const source = tasksById.get(descriptor.sourceTaskId);
  if (!source) {
    report3(issues, "revision_source_missing", "source_task_id", "\u627E\u4E0D\u5230\u539F\u6700\u7EC8\u4EFB\u52A1", descriptor.sourceTaskId);
  } else {
    if (!(/* @__PURE__ */ new Set(["done", "archived"])).has(text4(source.status).toLowerCase()) || !text4(source.result)) {
      report3(issues, "revision_source_status", "sourceTask.status", "\u539F\u6700\u7EC8\u4EFB\u52A1\u5FC5\u987B\u5DF2\u5B8C\u6210\u4E14\u7ED3\u679C\u5B8C\u6574", source.id);
    }
    if (text4(source.assignee) !== creativeFinalAssignee(source.body) || !isCrewFinalSynthesisTask(source)) {
      report3(issues, "revision_source_kind", "sourceTask", "\u7528\u6237\u4FEE\u8BA2\u6765\u6E90\u5FC5\u987B\u662F\u5BFC\u6F14\u6700\u7EC8\u5408\u6210\u5361", source.id);
    }
    if (sha256Text(String(source.result || "")) !== descriptor.sourceResultHash) {
      report3(issues, "revision_source_hash", "source_result_hash", "\u539F\u6700\u7EC8\u7ED3\u679C\u54C8\u5E0C\u4E0D\u5339\u914D", source.id);
    }
    const sourceProjectId = projectIdFromTask(source);
    if (sourceProjectId && sourceProjectId !== descriptor.projectId) {
      report3(issues, "revision_project", "project_id", "\u7528\u6237\u4FEE\u8BA2\u4E0D\u80FD\u8DE8\u9879\u76EE\u5F15\u7528\u6700\u7EC8\u7ED3\u679C", source.id);
    }
  }
  const brief = source ? inheritedRevisionBrief(source, tasksById, descriptor.projectId, issues) : null;
  if (!brief) report3(issues, "brief_contract", "sourceTask.rootTask.result", "\u539F\u6700\u7EC8\u4EFB\u52A1\u627E\u4E0D\u5230\u5BFC\u6F14\u6839\u5361\u4E2D\u7684 crew-brief/v3", source?.id);
  else validateBrief(brief, issues, finalTask.id);
  const expectedMetadata = [
    ["revision_schema", "crew-user-rework/v1"],
    ["source_final_task_id", descriptor.sourceTaskId],
    ["source_result_hash", descriptor.sourceResultHash],
    ["origin_role", descriptor.originRole],
    ["language", "zh-CN"]
  ];
  for (const [field2, wanted] of expectedMetadata) {
    if (metadata[field2] !== wanted) {
      report3(issues, `revision_metadata_${field2}`, `finalTask.metadata.${field2}`, `${field2} \u5FC5\u987B\u4E0E\u4FEE\u8BA2\u4EA4\u63A5\u4E00\u81F4`, finalTask.id);
    }
  }
  const manifestTask = brief?.task_kind === "video_prompt" && source ? inheritedRevisionAssetManifestTask(source, tasksById, descriptor.projectId) ?? source : null;
  const referenceAssets = brief?.task_kind === "video_prompt" && manifestTask ? normalizeAssetReferenceManifest(manifestTask, brief, issues) : void 0;
  const revisionResult = parseBareJsonObject2(finalTask.result);
  const revisionBrief = brief?.delivery_policy === DELIVERY_FIRST && revisionResult?.blocking_plan ? { ...brief, blocking_plan: revisionResult.blocking_plan } : brief;
  const finalPayload = brief ? parseFinalPayload(finalTask.result, issues, finalTask.id, brief.task_kind, referenceAssets ?? void 0, revisionBrief ?? void 0) : null;
  if (deliveryIssues(issues, brief?.delivery_policy === DELIVERY_FIRST).length > 0 || !brief || !finalPayload || !source) return { ok: false, issues };
  return {
    ok: true,
    issues,
    value: {
      finalTask,
      parentTasks: [source],
      parentTaskIds,
      brief,
      handoffs: {},
      finalPayload,
      metadata
    }
  };
}
function validateCrewFinalTask(input) {
  const issues = [];
  const tasksById = /* @__PURE__ */ new Map();
  for (const task of input.tasks) {
    if (!task?.id?.trim()) continue;
    if (tasksById.has(task.id)) {
      report3(issues, "task_id_duplicate", "tasks", `\u91CD\u590D task id: ${task.id}`, task.id);
    }
    tasksById.set(task.id, task);
  }
  const finalTask = tasksById.get(input.finalTaskId);
  if (!finalTask) {
    return {
      ok: false,
      issues: [
        {
          code: "final_task_missing",
          path: "finalTaskId",
          message: desktopT("crewContract.finalTaskMissing"),
          taskId: input.finalTaskId
        }
      ]
    };
  }
  const userRevision = userCrewRevisionDescriptor(finalTask.body);
  if (userRevision) return validateUserCrewRevisionFinalTask(finalTask, tasksById, userRevision);
  const expectedAssignee = creativeFinalAssignee(finalTask.body);
  const metadata = completionEvidence(finalTask, expectedAssignee, issues) ?? {};
  if (!hasFinalStage(finalTask, metadata)) {
    report3(issues, "final_stage", "finalTask.body", "\u6700\u7EC8\u4EFB\u52A1 stage \u5FC5\u987B\u662F final_synthesis", finalTask.id);
  }
  if (text4(finalTask.assignee) !== expectedAssignee) {
    report3(issues, "final_assignee", "finalTask.assignee", `\u6700\u7EC8\u4EFB\u52A1 assignee \u5FC5\u987B\u662F ${expectedAssignee}`, finalTask.id);
  }
  if (!(/* @__PURE__ */ new Set(["done", "archived"])).has(text4(finalTask.status).toLowerCase())) {
    report3(issues, "final_status", "finalTask.status", "\u6700\u7EC8\u4EFB\u52A1\u5FC5\u987B\u5DF2\u5B8C\u6210", finalTask.id);
  }
  const brief = canonicalBriefForFinalTask(finalTask, metadata, tasksById);
  const rootEvidence = brief ? validateRootTask(brief, tasksById, issues) : null;
  if (!brief) {
    report3(issues, "brief_contract", "rootTask.result", "\u627E\u4E0D\u5230\u5BFC\u6F14\u6839\u5361\u4E2D\u7684\u5B8C\u6574 crew-brief/v3", finalTask.id);
  } else {
    validateBrief(brief, issues, brief.brief_id);
    if (metadata.language !== "zh-CN") {
      report3(
        issues,
        "metadata_language",
        "finalTask.metadata.language",
        "\u6700\u7EC8 metadata.language \u5FC5\u987B\u662F zh-CN",
        finalTask.id
      );
    }
    if (metadata.task_kind !== brief.task_kind) {
      report3(
        issues,
        "metadata_task_kind",
        "finalTask.metadata.task_kind",
        "\u6700\u7EC8 metadata.task_kind \u5FC5\u987B\u4E0E brief \u4E00\u81F4",
        finalTask.id
      );
    }
    for (const key2 of ["root_task_id", "brief_id"]) {
      if (metadata[key2] !== brief.brief_id) {
        report3(issues, `metadata_${key2}`, `finalTask.metadata.${key2}`, `${key2} \u5FC5\u987B\u4E0E brief_id \u4E00\u81F4`, finalTask.id);
      }
    }
    if (metadata.brief_hash !== brief.brief_hash) {
      report3(
        issues,
        "metadata_brief_hash",
        "finalTask.metadata.brief_hash",
        "\u6700\u7EC8 metadata.brief_hash \u5FC5\u987B\u4E0E brief \u4E00\u81F4",
        finalTask.id
      );
    }
  }
  if (!brief || deliveryIssues(issues, brief.delivery_policy === DELIVERY_FIRST).some((issue2) => issue2.taskId === brief.brief_id)) return { ok: false, issues };
  const allParentTaskIds = parentIdsFor(finalTask, input.links ?? [], issues);
  const parentTaskIds = allParentTaskIds.filter((parentId) => {
    const parent = tasksById.get(parentId);
    const extra = brief?.creative_workflow === CREATIVE_WORKFLOW && brief.task_kind === "video_prompt" && (parent?.id === brief.brief_id || parent?.assignee === "production-designer");
    if (!extra) return true;
    if (!parent || !["done", "archived"].includes(String(parent.status)) || !parent.result?.trim() || parent.id !== brief.brief_id && !departmentLinked(parent, brief.brief_id, input.tasks, true)) {
      report3(issues, "parent_status", "task.parents", "\u9644\u52A0\u4F9D\u8D56\u987B\u4E3A\u672C\u8F6E\u5DF2\u5B8C\u6210\u5BFC\u6F14\u6216\u7F8E\u672F\u4EFB\u52A1", parentId);
    }
    return false;
  });
  const parentTasks = [];
  const roles = [];
  const handoffs = {};
  const decisions = [];
  for (const parentId of parentTaskIds) {
    const parent = tasksById.get(parentId);
    if (!parent) {
      report3(issues, "parent_missing", "links", `\u627E\u4E0D\u5230 parent task ${parentId}`, finalTask.id);
      continue;
    }
    parentTasks.push(parent);
    if (brief) {
      const departmentParents = parentIdsFor(parent, input.links ?? [], issues, `tasks.${parent.id}`);
      if (!departmentLinked({ ...parent, parents: departmentParents }, brief.brief_id, input.tasks, brief.creative_workflow === CREATIVE_WORKFLOW)) {
        report3(
          issues,
          "department_root_link",
          `tasks.${parent.id}.parents`,
          "\u6BCF\u5F20\u90E8\u95E8\u5361\u5FC5\u987B\u4E14\u53EA\u80FD\u76F4\u63A5\u4F9D\u8D56 brief_id \u5BF9\u5E94\u7684\u6839\u5361",
          parent.id
        );
      }
    }
    const role = text4(parent.assignee);
    roles.push(role);
    if (!(/* @__PURE__ */ new Set(["done", "archived"])).has(text4(parent.status).toLowerCase())) {
      report3(issues, "parent_status", "parent.status", `parent ${parent.id} \u5FC5\u987B\u662F done \u6216 archived`, parent.id);
    }
    if (!DEPARTMENTS.has(role)) {
      report3(issues, "parent_role", "parent.assignee", `\u975E\u6CD5\u5267\u7EC4 parent assignee: ${role || "(empty)"}`, parent.id);
      continue;
    }
    const department = role;
    const result = parseBareJsonObject2(parent.result);
    if (!result) {
      report3(
        issues,
        "handoff_json",
        "parent.result",
        "\u90E8\u95E8 result \u5FC5\u987B\u662F\u5B8C\u6574\u3001\u65E0 Markdown \u56F4\u680F\u7684 JSON \u5BF9\u8C61",
        parent.id
      );
      continue;
    }
    handoffs[department] = result;
    if (brief) {
      const parentDecisionIds = validateDepartmentHandoff({
        department,
        result,
        task: parent,
        brief,
        expectedSchema: brief.creative_workflow === CREATIVE_WORKFLOW && department !== "production-designer" ? creativeSchema(department, brief) : HANDOFF_SCHEMAS[department],
        issues
      });
      decisions.push(...parentDecisionIds.map((id) => ({ id, taskId: parent.id })));
    }
  }
  if (brief?.creative_workflow === CREATIVE_WORKFLOW && handoffs.cinematographer && handoffs.gaffer) {
    validateCreativeHandoff(handoffs.cinematographer, "cinematographer", brief, String(handoffs.cinematographer.task_id), issues, handoffs.gaffer);
  }
  if (new Set(roles).size !== roles.length) {
    report3(issues, "parent_assignee_duplicate", "parents", "\u6BCF\u4E2A parent \u7684 assignee \u5FC5\u987B\u552F\u4E00", finalTask.id);
  }
  if (brief) {
    const expectedRoles = brief.task_kind === "video_prompt" ? [...VIDEO_FINAL_HANDOFF_DEPARTMENTS] : brief.required_departments;
    if (!sameStringSet(roles, expectedRoles)) {
      report3(
        issues,
        "parent_role_set",
        "parents",
        brief.task_kind === "video_prompt" ? "\u89C6\u9891\u6700\u7EC8\u4EFB\u52A1\u53EA\u80FD\u4F9D\u8D56\u6444\u5F71\u4E0E\u706F\u5149\uFF1B\u7F8E\u672F\u7ED3\u679C\u7531\u672C\u5730\u753B\u5E03\u6D88\u8D39" : "parent \u89D2\u8272\u96C6\u5408\u5FC5\u987B\u4E0E required_departments \u5B8C\u5168\u4E00\u81F4",
        finalTask.id
      );
    }
    const metadataParents = stringArray(metadata.parent_task_ids ?? metadata.real_parent_task_ids);
    if (!metadataParents || !sameStringSet(metadataParents, parentTaskIds)) {
      report3(
        issues,
        "metadata_parent_task_ids",
        "finalTask.metadata.parent_task_ids",
        "metadata.parent_task_ids \u5FC5\u987B\u4E0E\u771F\u5B9E links \u5B8C\u5168\u4E00\u81F4",
        finalTask.id
      );
    }
    const metadataSchemas = handoffSchemaArray(metadata.handoff_schemas, expectedRoles);
    const expectedSchemas = expectedRoles.map((role) => brief.creative_workflow === CREATIVE_WORKFLOW && role !== "production-designer" ? creativeSchema(role, brief) : HANDOFF_SCHEMAS[role]);
    if (!metadataSchemas || !sameStringSet(metadataSchemas, expectedSchemas)) {
      report3(
        issues,
        "metadata_handoff_schemas",
        "finalTask.runs[-1].metadata.handoff_schemas",
        "metadata.handoff_schemas \u5FC5\u987B\u4E0E\u771F\u5B9E\u90E8\u95E8 handoff \u5B8C\u5168\u4E00\u81F4",
        finalTask.id
      );
    }
    const departmentTaskMap = rootEvidence?.metadata.department_task_map;
    const dispatchedRoles = brief.required_departments;
    const mappedRoles = isRecord4(departmentTaskMap) ? Object.keys(departmentTaskMap) : [];
    const validDepartmentMap = brief.task_kind === "video_prompt" ? sameStringSet(mappedRoles, VIDEO_FINAL_HANDOFF_DEPARTMENTS) || sameStringSet(mappedRoles, CREW_DEPARTMENTS) : sameStringSet(mappedRoles, dispatchedRoles);
    if (!isRecord4(departmentTaskMap) || !validDepartmentMap) {
      report3(
        issues,
        "root_department_task_map",
        "rootTask.runs[-1].metadata.department_task_map",
        "\u6839\u5361 department_task_map \u5FC5\u987B\u6070\u597D\u5217\u51FA\u672C\u8F6E\u6240\u9700\u90E8\u95E8",
        rootEvidence?.task.id ?? brief.brief_id
      );
    } else {
      for (const role of dispatchedRoles) {
        const mappedTaskId = text4(departmentTaskMap[role]);
        const task = input.tasks.find((candidate) => candidate.id === mappedTaskId && candidate.assignee === role);
        if (!task || departmentTaskMap[role] !== task.id) {
          report3(
            issues,
            "root_department_task_id",
            `rootTask.runs[-1].metadata.department_task_map.${role}`,
            "\u6839\u5361\u8BB0\u5F55\u7684\u90E8\u95E8 task id \u5FC5\u987B\u4E0E\u771F\u5B9E\u56FE\u4E00\u81F4",
            rootEvidence?.task.id ?? brief.brief_id
          );
        } else {
          const mappedParents = parentIdsFor(task, input.links ?? [], issues, `tasks.${task.id}`);
          if (!departmentLinked({ ...task, parents: mappedParents }, brief.brief_id, input.tasks, brief.creative_workflow === CREATIVE_WORKFLOW)) {
            report3(
              issues,
              "department_root_link",
              `tasks.${task.id}.parents`,
              "\u6BCF\u5F20\u90E8\u95E8\u5361\u5FC5\u987B\u4E14\u53EA\u80FD\u76F4\u63A5\u4F9D\u8D56 brief_id \u5BF9\u5E94\u7684\u6839\u5361",
              task.id
            );
          }
        }
      }
    }
  }
  const resolutions = resolvedDecisionIds(metadata);
  for (const decision of decisions) {
    if (!resolutions.has(decision.id)) {
      report3(
        issues,
        "unresolved_director_decision",
        "finalTask.metadata.resolutions",
        `\u672A\u89E3\u51B3\u5BFC\u6F14\u88C1\u51B3 ${decision.id}`,
        decision.taskId
      );
    }
  }
  const manifestTask = rootEvidence?.task && assetReferenceManifestRecord(rootEvidence.task) ? rootEvidence.task : finalTask;
  const originalReferenceAssets = brief?.task_kind === "video_prompt" ? normalizeAssetReferenceManifest(manifestTask, brief, issues) : void 0;
  const referenceAssets = brief && rootEvidence?.task ? extendCrewArtReferenceManifest(originalReferenceAssets, { rootTask: rootEvidence.task, brief, tasks: input.tasks, links: input.links }) : originalReferenceAssets;
  const finalPayload = brief ? parseFinalPayload(finalTask.result, issues, finalTask.id, brief.task_kind, referenceAssets ?? void 0, brief) : null;
  if (brief?.task_kind === "video_prompt" && (finalPayload?.schema === "final-video-prompts/v2" || finalPayload?.schema === "final-video-prompts/v3")) {
    if (finalPayload.schema === "final-video-prompts/v2") {
      if (finalPayload.generation_plan || brief.delivery_policy === DELIVERY_FIRST) {
        validateUnitPerformanceCoverage({ "15s": finalPayload.variants["15s"] ?? [], "30s": finalPayload.variants["30s"] }, brief.performance_blocks, issues, finalTask.id);
      }
      if (brief.delivery_policy !== DELIVERY_FIRST && /^generation_policy:\s*performance-first\/v1\s*$/m.test(finalTask.body || "") && !finalPayload.generation_plan) {
        report3(
          issues,
          "video_generation_plan_required",
          "finalTask.result.generation_plan",
          "\u672C\u5361\u8981\u6C42\u5206\u522B\u89C4\u5212 15/30 \u79D2\u7248\u672C\uFF0C\u5E76\u63D0\u4F9B\u591A\u4EBA\u58F0\u97F3\u5217\u8868\u4E0E\u9010\u5B57\u4E00\u81F4\u7684\u9996\u5C3E\u540C\u955C\u72B6\u6001\uFF1B\u4E0D\u5F97\u6CBF\u7528\u65E7\u9010 CUT \u6587\u4EF6",
          finalTask.id
        );
      }
    }
    const timedBrief = dpFinalTiming(brief) && handoffs.cinematographer ? resolveDpTiming(brief, handoffs.cinematographer, handoffs.gaffer) : brief;
    const briefShots = timedBrief.cut_plan.map((cut) => ({
      shot_id: cut.cut_id,
      duration_seconds: crewDurationSeconds(cut.duration),
      audible_speaker: String(cut.audible_speaker || "").trim()
    }));
    const finalShots = finalPayload.shots;
    if (dpFinalTiming(brief)) {
      const planned = timedBrief.prompt_plan?.units ?? [];
      const selected = selectedPromptVariant(finalPayload);
      if (!selected || JSON.stringify(finalPayload.variants[selected.key]?.map((unit) => unit.shot_ids)) !== JSON.stringify(planned.map((unit) => unit.shot_ids))) {
        report3(issues, "final_video_grouping_mismatch", "finalTask.result.variants", "\u6210\u54C1\u5206\u7EC4\u5FC5\u987B\u4F7F\u7528\u6444\u5F71\u7684\u672C\u8F6E\u6700\u7EC8\u5206\u7EC4", finalTask.id);
      }
    }
    const matchesBrief = briefShots.length === finalShots.length && briefShots.every(
      (shot, index) => shot.shot_id === finalShots[index]?.shot_id && shot.duration_seconds === finalShots[index]?.duration_seconds
    );
    if (!matchesBrief) {
      report3(
        issues,
        "final_video_shots_mismatch",
        "finalTask.result.shots",
        "\u89C6\u9891\u6700\u7EC8\u5305\u7684 shots \u5FC5\u987B\u9010\u9879\u5339\u914D\u672C\u8F6E\u6765\u6E90\u7684 CUT id \u4E0E\u5B9E\u9645\u6574\u6570\u65F6\u957F",
        finalTask.id
      );
    }
    if (matchesBrief && briefShots.some((shot, index) => shot.audible_speaker !== finalShots[index]?.audible_speaker)) {
      issues.push({
        code: "creative_difference",
        path: "finalTask.result.shots",
        taskId: finalTask.id,
        message: sourceText("theLatestDeliveryChangesSpeakersFromTheUpstream"),
        severity: "warning",
        autoRework: false
      });
    }
  }
  if (deliveryIssues(issues, brief?.delivery_policy === DELIVERY_FIRST).length > 0 || !brief || !finalPayload) return { ok: false, issues };
  return {
    ok: true,
    issues,
    value: { finalTask, parentTasks, parentTaskIds, brief, handoffs, finalPayload, metadata }
  };
}

// electron/kanban/crewDispatchFreshness.ts
function validateDispatchFreshness(brief, task) {
  const body = task.body || "";
  const issues = [];
  const issue2 = (field2, message) => issues.push({
    code: "dispatch_projection_stale",
    path: `department.${task.id}.body.${field2}`,
    taskId: brief.brief_id,
    message: sourceText("firstUseKanbanShowToObtainBodyVersion", { value1: message })
  });
  const duration = body.match(/^\s*total_duration:\s*(\d+(?:\.\d+)?)/m);
  if (duration && Number(duration[1]) !== brief.total_duration) issue2("total_duration", "\u90E8\u95E8\u5361\u65F6\u957F\u4E0E\u5F53\u524D brief \u4E0D\u4E00\u81F4");
  for (const field2 of ["brief_id", "brief_hash"]) {
    const match = body.match(new RegExp(`^\\s*${field2}:\\s*(\\S+)`, "m"));
    if (match && match[1] !== brief[field2]) issue2(field2, "\u90E8\u95E8\u5361\u5F15\u7528\u4E86\u65E7\u7248 brief");
  }
  if (brief.creative_workflow !== "director-acting-dp/v1" && task.assignee === "gaffer" && lightingRequirementIds(brief, body).includes("__invalid_lighting_projection__")) {
    issue2("lighting_requirement_ids", "\u706F\u5149\u5361\u4ECD\u542B\u5F53\u524D brief \u4E2D\u4E0D\u5B58\u5728\u7684\u5FC5\u89C1\u8981\u6C42");
  }
  return issues;
}

// electron/kanban/deliveryPromptFormat.ts
var key = (line) => line.normalize("NFKC").trim().replace(/^#{1,6}\s*/, "").replace(/^\d+[.、)．]\s*/, "").replace(/^[【[(](.*)[】\])]$/, "$1").replace(/\s+/g, "").toUpperCase();
var aliases = new Map(VIDEO_PROMPT_SECTION_HEADINGS.flatMap((heading, index) => [heading, ...heading.split(" / ")].map((alias) => [key(alias), index])));
function validateDeliveryPromptContent(prompt, issues, taskId, path2) {
  for (const index of [0, 3, 6, 7]) {
    const heading = VIDEO_PROMPT_SECTION_HEADINGS[index];
    const start = prompt.indexOf(`${heading}
`);
    const next = start < 0 ? -1 : prompt.indexOf(`

${VIDEO_PROMPT_SECTION_HEADINGS[index + 1]}
`, start);
    const text5 = start < 0 ? "" : prompt.slice(start + heading.length + 1, next < 0 ? void 0 : next).trim();
    if (!text5 || /^(?:无|略|同上|待填写|待补充|TODO|TBD)[。.!！]?$/iu.test(text5)) {
      issues.push({
        code: "video_prompt_missing_content",
        taskId,
        path: `${path2}.${heading.split(" / ")[1]}`,
        message: sourceText("lacksActualContentCompleteOnlyThisUnitS", { value1: heading.split(" / ")[0] })
      });
    }
  }
}

// electron/kanban/crewWorkflowIntegrity.ts
function field(task, name) {
  const line = task.body?.match(new RegExp(`^\\s*${name}:\\s*([^\\r\\n]+)`, "m"));
  if (line) return line[1].trim();
  try {
    const body = JSON.parse(task.body || "{}");
    return body[name] ?? body.crew_brief?.[name];
  } catch {
    return void 0;
  }
}
function validateCrewWorkflowIntegrity(source, tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const parents = (task) => (task.parents ?? task.parent_ids ?? []).map((id) => byId.get(id)).filter(Boolean);
  const isRoot = (task) => task.assignee === "film-director" && ["root_orchestration", "director_revision"].includes(String(field(task, "stage")));
  const roots = [...new Map([source, ...parents(source), ...parents(source).flatMap(parents)].filter(isRoot).map((task) => [task.id, task])).values()];
  if (!roots.some((root2) => field(root2, "task_kind") === "video_prompt")) return [];
  const fail2 = (message) => [{ code: "crew_workflow_integrity", taskId: source.id, path: "task.parents", message }];
  if (roots.length !== 1) return fail2("\u4EFB\u52A1\u5FC5\u987B\u5C5E\u4E8E\u552F\u4E00\u7684\u672C\u8F6E\u5BFC\u6F14\u6839\u5361");
  const root = roots[0];
  if ((root.parents ?? root.parent_ids ?? []).length) return fail2("\u5BFC\u6F14\u6839\u5361\u4E0D\u80FD\u7B49\u5F85\u4E0B\u6E38\u8349\u7A3F\uFF1B\u8BF7\u79FB\u9664\u53CD\u5411\u4F9D\u8D56");
  const creative = creativeBody(root.body);
  const roles = ["cinematographer", "gaffer", "production-designer"];
  const children = tasks.filter((task) => departmentLinked(task, root.id, tasks, creative) && roles.includes(task.assignee || ""));
  if (source.id === root.id) {
    const declared = String(field(root, "required_departments") || "");
    const required2 = declared.includes("production-designer") ? roles : roles.slice(0, 2);
    if (required2.some((role) => children.filter((task) => task.assignee === role).length !== 1) || roles.some((role) => children.filter((task) => task.assignee === role).length > 1)) {
      return fail2("\u5BFC\u6F14\u987B\u521B\u5EFA\u540C\u8F6E\u8868\u6F14\u548C\u6444\u5F71\u5361\uFF1B\u53EA\u6709\u58F0\u660E\u8D44\u4EA7\u5236\u4F5C\u65F6\u624D\u5FC5\u987B\u6D3E\u53D1\u7F8E\u672F\u5361");
    }
    const expected = children.filter((task) => task.assignee !== "production-designer").map((task) => task.id);
    const finals = tasks.filter((task) => task.assignee === creativeFinalAssignee(task.body) && field(task, "stage") === "final_synthesis" && expected.every((id) => task.parents?.includes(id)) && task.parents?.every((id) => expected.includes(id) || id === root.id || children.some((child) => child.id === id && child.assignee === "production-designer")));
    if (finals.length !== 1) return fail2("\u987B\u521B\u5EFA\u552F\u4E00\u6700\u7EC8\u7EC4\u88C5\u5361\uFF0C\u53EA\u4F9D\u8D56\u672C\u8F6E\u6444\u5F71\u548C\u8868\u6F14\u5361\uFF1B\u7F8E\u672F\u72EC\u7ACB\u4EA4\u4ED8");
  } else if (field(source, "stage") === "final_synthesis") {
    const all = parents(source);
    const direct = all.filter((task) => ["cinematographer", "gaffer"].includes(task.assignee || ""));
    if (direct.length !== 2 || all.length !== (source.parents ?? source.parent_ids ?? []).length || ["cinematographer", "gaffer"].some((role) => direct.filter((task) => task.assignee === role).length !== 1) || all.some((task) => task.id !== root.id && !departmentLinked(task, root.id, tasks, creative) || !["film-director", "cinematographer", "gaffer", "production-designer"].includes(task.assignee || "") || task.status !== "done" || !task.result?.trim())) {
      return fail2("\u6700\u7EC8\u7EC4\u88C5\u987B\u7B49\u5F85\u672C\u8F6E\u6444\u5F71\u548C\u8868\u6F14\u7684\u771F\u5B9E\u5DF2\u5B8C\u6210\u4EA4\u63A5");
    }
  } else if (roles.includes(source.assignee || "") && !departmentLinked(source, root.id, tasks, creative)) {
    return fail2("\u90E8\u95E8\u4EFB\u52A1\u53EA\u80FD\u4F9D\u8D56\u5F53\u524D\u5BFC\u6F14\u6839\u5361");
  }
  if (creative && source.assignee === "cinematographer") {
    const actor = parents(source).find((t) => t.assignee === "gaffer");
    if (!actor || actor.status !== "done" || !actor.result?.trim()) return fail2("\u6444\u5F71\u987B\u7B49\u5F85\u672C\u8F6E\u771F\u5B9E\u8868\u6F14\u4EA4\u63A5\u5B8C\u6210");
  }
  if (creative && field(source, "stage") === "final_synthesis") {
    const direct = parents(source), actor = direct.find((t) => t.assignee === "gaffer"), dp = direct.find((t) => t.assignee === "cinematographer");
    if (!actor || !dp?.parents?.includes(actor.id)) return fail2("\u6700\u7EC8\u6444\u5F71\u548C\u8868\u6F14\u5FC5\u987B\u6765\u81EA\u540C\u4E00\u6761\u5B9E\u9645\u4F9D\u8D56\u94FE");
  }
  return [];
}

// electron/kanban/integerTiming.ts
var TIME_FIELDS = /* @__PURE__ */ new Set(["duration", "duration_seconds", "total_duration", "start_seconds", "end_seconds"]);
function validateIntegerTiming(value, taskId, path2 = "result") {
  if (Array.isArray(value)) return value.flatMap((item, index) => validateIntegerTiming(item, taskId, `${path2}[${index}]`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key2, item]) => {
    if (!TIME_FIELDS.has(key2) && key2 !== "time_range") return validateIntegerTiming(item, taskId, `${path2}.${key2}`);
    const seconds = crewDurationSeconds(item);
    const hasFractionalOperand = typeof item === "string" && (item.normalize("NFKC").match(/\d+\.\d+/g) || []).some((number) => !Number.isInteger(Number(number)));
    const valid = key2 === "time_range" ? !hasFractionalOperand : seconds !== null && Number.isInteger(seconds) && !hasFractionalOperand;
    return valid ? [] : [{
      code: "integer_timing",
      taskId,
      path: `${path2}.${key2}`,
      message: sourceText("durationsAndEventTimingMustUseIntegerSeconds")
    }];
  });
}

// electron/kanban/crewSubmissionGate.ts
function validateCrewSubmission(input) {
  const issues = [];
  const fail2 = (code, message, path2 = "submission") => ({
    ok: false,
    issues: [{ code, path: path2, message, taskId: input.taskId }]
  });
  const source = input.tasks.find((task2) => task2.id === input.taskId);
  if (!source || !input.workerSessionId) return fail2("submission_identity", "\u7F3A\u5C11\u53EF\u4FE1\u4EFB\u52A1\u6216\u5DE5\u4F5C\u4F1A\u8BDD");
  let result;
  try {
    result = normalizeCrewDelivery(input.result);
  } catch (error) {
    if (crewAcceptanceEnabled()) return fail2("submission_normalization", String(error), "result");
    result = structuredClone(input.result);
  }
  const metadata = { ...input.metadata };
  let deliveryFirst = hasDeliveryFirstPolicy(source.body) || creativeBody(source.body);
  const directParents = (source.parents ?? []).map((id) => input.tasks.find((task2) => task2.id === id)).filter(Boolean);
  const rootCandidates = source.assignee === "film-director" && !isCrewFinalSynthesisTask(source) ? [source] : [...directParents, ...directParents.flatMap((parent) => (parent.parents ?? []).map((id) => input.tasks.find((task2) => task2.id === id)).filter(Boolean))];
  const roots = [...new Map(rootCandidates.filter((root2) => root2.assignee === "film-director" && (hasDeliveryFirstPolicy(root2.body) || creativeBody(root2.body)) && !isCrewFinalSynthesisTask(root2)).map((root2) => [root2.id, root2])).values()];
  const root = roots.length === 1 ? roots[0] : void 0;
  if (/^timing_policy:\s*integer-seconds\/v1\s*$/m.test(root?.body || source.body || "")) {
    const timingIssues = validateIntegerTiming(input.result, input.taskId);
    if (timingIssues.length) return { ok: false, issues: timingIssues };
  }
  if (root) {
    deliveryFirst = true;
    const fields = { root_task_id: root.id, brief_id: root.id, brief_hash: `brief-v1:${root.id}`, task_kind: "video_prompt" };
    for (const [key2, value] of Object.entries(fields)) metadata[key2] ??= value;
    if (root.id === source.id) {
      const raw = result.schema === "director-plan/v1" ? result.brief ?? result : result;
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const brief = raw;
        brief.brief_id = root.id;
        brief.brief_hash ??= fields.brief_hash;
        brief.schema ??= "crew-brief/v3";
        brief.delivery_policy = DELIVERY_FIRST;
        if (creativeBody(root.body)) brief.creative_workflow = CREATIVE_WORKFLOW;
        if (dpFinalTimingBody(root.body)) {
          if (brief.timing_owner !== DP_FINAL_TIMING) return fail2("timing_owner", "\u65B0\u4EFB\u52A1\u987B\u660E\u786E\u7531\u6444\u5F71\u6700\u7EC8\u5B9A\u65F6", "result.brief.timing_owner");
        }
      }
      if (!metadata.department_task_map) {
        const children = input.tasks.filter((child) => departmentLinked(child, root.id, input.tasks, creativeBody(root.body)) && ["cinematographer", "gaffer", "production-designer"].includes(child.assignee || ""));
        if (new Set(children.map((child) => child.assignee)).size === children.length) metadata.department_task_map = Object.fromEntries(children.map((child) => [child.assignee, child.id]));
      }
      const suppliedMap = metadata.department_task_map;
      if (creativeBody(root.body) && suppliedMap && typeof suppliedMap === "object" && !Array.isArray(suppliedMap)) {
        const aliases2 = { cinematography: "cinematographer", performance: "gaffer", production_design: "production-designer" };
        const pairs = Object.entries(suppliedMap).map(([role, id]) => {
          const child = input.tasks.find((task2) => task2.id === id && task2.assignee === (aliases2[role] ?? role) && departmentLinked(task2, root.id, input.tasks, true));
          return child && ["cinematographer", "gaffer", "production-designer"].includes(child.assignee || "") ? [child.assignee, id] : null;
        });
        if (pairs.length && pairs.every((pair) => pair !== null) && new Set(pairs.map((pair) => pair[0])).size === pairs.length) {
          metadata.department_task_map = Object.fromEntries(pairs);
        }
      }
      const map = metadata.department_task_map;
      if (map && typeof map === "object" && !Array.isArray(map)) {
        const entries = map;
        const finalId = entries.final_synthesis;
        const final = input.tasks.find((child) => child.id === finalId && child.assignee === creativeFinalAssignee(child.body) && isCrewFinalSynthesisTask(child));
        const parentIds = Object.entries(entries).filter(([role]) => role !== "final_synthesis" && role !== "production-designer").map(([, id]) => id);
        if (final && final.parents?.length === parentIds.length && final.parents.every((id) => parentIds.includes(id)) && (!metadata.final_task_id || metadata.final_task_id === final.id)) {
          metadata.department_task_map = Object.fromEntries(Object.entries(entries).filter(([role]) => role !== "final_synthesis"));
          metadata.final_task_id = final.id;
        }
      }
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const brief = raw;
        if (brief.task_kind === "video_prompt" && Array.isArray(brief.cut_plan)) {
          brief.blocking_plan = orderBlockingChanges(
            brief.blocking_plan,
            brief.cut_plan.filter((item) => Boolean(item) && typeof item === "object" && !Array.isArray(item) && typeof item.cut_id === "string" && "duration" in item)
          );
        }
        if (brief.task_kind === "video_prompt") {
          const entries = Object.entries(metadata.department_task_map ?? {});
          const roles = ["cinematographer", "gaffer", "production-designer"];
          if (entries.length > 0 && entries.every(([role, id]) => roles.includes(role) && input.tasks.some((child) => child.id === id && child.assignee === role && departmentLinked(child, root.id, input.tasks, creativeBody(root.body))))) {
            if (brief.required_departments === void 0) brief.required_departments = entries.map(([role]) => role);
            else if (Array.isArray(brief.required_departments) && brief.required_departments.every((role) => roles.includes(String(role)))) {
              brief.required_departments = [.../* @__PURE__ */ new Set([...brief.required_departments, ...entries.map(([role]) => role)])];
            }
          }
        }
      }
    } else if (source.assignee === "cinematographer" || source.assignee === "gaffer") {
      const parentBrief = briefRecord(root);
      const identity = {
        ...fields,
        task_id: source.id,
        role: source.assignee,
        schema: creativeSchema(source.assignee, parentBrief),
        format_mode: parentBrief?.format_mode
      };
      for (const [key2, value] of Object.entries(identity)) {
        result[key2] ??= value;
        metadata[key2] ??= result[key2];
      }
      result.director_decisions_needed ??= [];
      metadata.status ??= result.status;
      if (source.assignee === "gaffer" && creativeBody(root.body) && parentBrief && Array.isArray(parentBrief.performance_blocks) && Array.isArray(result.cuts)) {
        const blocks = parentBrief.performance_blocks;
        for (const value of result.cuts) {
          if (!value || typeof value !== "object" || Array.isArray(value)) continue;
          const cut = value;
          if (!Array.isArray(cut.events)) continue;
          for (const value2 of cut.events) {
            if (!value2 || typeof value2 !== "object" || Array.isArray(value2)) continue;
            const event = value2;
            if ("speaker" in event || !event.dialogue) continue;
            const matches = blocks.filter((block) => block && typeof block === "object" && block.kind === "dialogue" && block.text === event.dialogue && block.audible_speaker === event.subject);
            if (matches.length === 1) event.speaker = matches[0].audible_speaker;
          }
        }
      }
    } else if (isCrewFinalSynthesisTask(source)) {
      metadata.language ??= "zh-CN";
      metadata.parent_task_ids ??= [...source.parents ?? []];
      metadata.department_task_map ??= Object.fromEntries(directParents.map((parent) => [parent.assignee, parent.id]));
      metadata.handoff_schemas ??= directParents.map((parent) => creativeSchema(parent.assignee || "", briefRecord(root)));
    }
  }
  if (/^crew-repair-scope\/v1 /m.test(source.body || "") && source.created_by === "oxlyc-production-coordinator") {
    if ("task_id" in result) result.task_id = source.id;
    if ("task_id" in metadata) metadata.task_id = source.id;
  }
  if (isCrewFinalSynthesisTask(source) && source.body?.includes("final-video-prompts/v3") && result.schema !== "final-video-prompts/v3") {
    return fail2("video_result_schema", "\u5F53\u524D\u6700\u7EC8\u5361\u987B\u4EA4 final-video-prompts/v3 \u7684\u7528\u6237\u76EE\u6807\u65F6\u957F\u5355\u7248\u7ED3\u679C\uFF0C\u672A\u6307\u5B9A\u9ED8\u8BA430\u79D2", "result.schema");
  }
  const creativeRoot = rootCandidates.find((t) => t.assignee === "film-director" && creativeBody(t.body) && !isCrewFinalSynthesisTask(t));
  if (creativeRoot) {
    const unwrapSubmission = (obj) => {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return void 0;
      const rec3 = obj;
      if (rec3.submission && typeof rec3.submission === "object" && !Array.isArray(rec3.submission)) {
        return { ...rec3, ...rec3.submission };
      }
      return rec3;
    };
    const activeRes = unwrapSubmission(result) || result;
    const rootRes = creativeRoot.id === source.id ? activeRes : unwrapSubmission(taskResult(creativeRoot)) || taskResult(creativeRoot);
    const rawSource = rootRes.brief ?? (rootRes.schema === "crew-brief/v3" ? rootRes : rootRes.cut_plan ? rootRes : void 0);
    const raw = rawSource && typeof rawSource === "object" && !Array.isArray(rawSource) ? { schema: "crew-brief/v3", creative_workflow: CREATIVE_WORKFLOW, delivery_policy: DELIVERY_FIRST, brief_id: creativeRoot.id, ...rawSource } : null;
    const brief = raw && typeof raw === "object" ? normalizeBrief(raw) : null;
    if (brief) brief.creative_workflow = CREATIVE_WORKFLOW;
    if (brief && /^prompt_template_schema:\s*video-prompt-template\/v1\s*$/m.test(creativeRoot.body || "")) {
      brief.prompt_template_required = true;
    }
    const integrity = validateCrewWorkflowIntegrity(source, input.tasks);
    if (integrity.length) return { ok: false, issues: integrity };
    if (brief) {
      validateCreativePlan(brief, issues, creativeRoot.id);
      if (isCrewFinalSynthesisTask(source) && (hasCrewPromptTemplate(brief) || brief.prompt_template_required)) {
        const variants = activeRes.variants && typeof activeRes.variants === "object" && !Array.isArray(activeRes.variants) ? activeRes.variants : {};
        for (const [variant, units] of Object.entries(variants)) {
          if (!Array.isArray(units)) continue;
          for (const [index, unit] of units.entries()) {
            const prompt = unit && typeof unit === "object" && !Array.isArray(unit) ? unit.prompt : void 0;
            if (typeof prompt !== "string" || parseSwsPromptLayout(prompt)?.template !== CREW_PROMPT_TEMPLATE) {
              issues.push({
                code: "creative_contract",
                taskId: source.id,
                path: `finalTask.result.variants.${variant}[${index}].prompt`,
                message: sourceText("newProductionMustFollowTheConfirmedVideoPrompt")
              });
            }
          }
        }
      }
      if (source.assignee === "cinematographer" || source.assignee === "gaffer") {
        const actor = directParents.find((t) => t.assignee === "gaffer");
        validateCreativeHandoff(result, source.assignee, brief, source.id, issues, actor ? taskResult(actor) : void 0);
      }
    }
    const blocking = deliveryIssues(issues, deliveryFirst);
    if (blocking.length) return { ok: false, issues: blocking };
  }
  if (!crewAcceptanceEnabled()) {
    if ((isCrewFinalSynthesisTask(source) || ["final-prompt/v1", "final-video-prompts/v2", "final-video-prompts/v3"].includes(String(result.schema))) && !parseUncheckedFinalPrompt(JSON.stringify(result))) {
      return fail2("final_storage_format", "\u6700\u7EC8\u7ED3\u679C\u7F3A\u5C11\u53EF\u5BFC\u51FA\u7684\u5B8C\u6574\u6B63\u6587\uFF1B\u8BF7\u63D0\u4EA4\u5DF2\u4FDD\u5B58\u8349\u7A3F\uFF0C\u5B8C\u6210\u6458\u8981\u4E0D\u80FD\u66FF\u4EE3\u6B63\u6587", "result");
    }
    const integrity = validateCrewWorkflowIntegrity(source, input.tasks);
    if (integrity.length) return { ok: false, issues: integrity };
    metadata.acceptance_disabled = true;
    metadata.delivery_warnings = [
      ...Array.isArray(metadata.delivery_warnings) ? metadata.delivery_warnings : [],
      ...issues.filter((issue2) => issue2.severity === "warning")
    ];
    return { ok: true, result, metadata };
  }
  const task = { ...source, status: "done", result: JSON.stringify(result), runs: [{
    profile: source.assignee,
    status: "done",
    outcome: "completed",
    metadata: { ...metadata, worker_session_id: input.workerSessionId }
  }] };
  const tasks = input.tasks.map((item) => item.id === task.id ? task : item);
  const tasksById = new Map(tasks.map((item) => [item.id, item]));
  if (isCrewFinalSynthesisTask(task)) {
    const checked = validateCrewFinalTask({ finalTaskId: task.id, tasks });
    if (!checked.ok) return checked;
    result = checked.value.finalPayload;
    issues.push(...checked.issues);
    deliveryFirst = checked.value.brief.delivery_policy === DELIVERY_FIRST;
    if (deliveryFirst && checked.value.finalPayload.schema === "final-video-prompts/v2") {
      for (const [variant, units] of Object.entries(checked.value.finalPayload.variants)) {
        units.forEach((unit, index) => validateDeliveryPromptContent(
          unit.prompt,
          issues,
          task.id,
          `finalTask.result.variants.${variant}[${index}].prompt`
        ));
      }
    }
  } else if (task.assignee === "film-director" && /(?:^|\n)\s*(?:stage:\s*(?:root_orchestration|director_revision)|plan_gate:\s*director-plan\/v1)/.test(task.body || "")) {
    const raw = briefRecord(task);
    if (raw && (raw.creative_workflow === CREATIVE_WORKFLOW || creativeBody(task.body))) {
      raw.schema ??= "crew-brief/v3";
      raw.brief_id = task.id;
      raw.delivery_policy = DELIVERY_FIRST;
      raw.creative_workflow = CREATIVE_WORKFLOW;
      raw.task_kind ??= "video_prompt";
      raw.format_mode ??= "controlled_multi_shot_sequence";
      raw.required_departments ??= ["gaffer", "cinematographer", "production-designer"];
    }
    const brief = raw && normalizeBrief(raw);
    if (!brief) {
      if (raw?.task_kind === "video_prompt") {
        if (!Array.isArray(raw.required_departments)) issues.push({
          code: "brief_contract",
          taskId: task.id,
          path: "rootTask.result.brief.required_departments",
          message: sourceText("requiredDepartmentsMustBeAnArrayOfDispatched")
        });
        else if (raw.required_departments.some((role) => !["cinematographer", "gaffer", "production-designer"].includes(String(role)))) {
          issues.push({
            code: "brief_contract",
            taskId: task.id,
            path: "rootTask.result.brief.required_departments",
            message: sourceText("requiredDepartmentsMayContainOnlyCinematographerGafferAnd", { value1: JSON.stringify(raw.required_departments) })
          });
        }
        const requiredBriefFields = raw.creative_workflow === CREATIVE_WORKFLOW || creativeBody(task.body) ? ["cut_plan"] : ["cut_plan", "performance_blocks", "coverage_plan", "director_shot_plan", "lighting_beats"];
        for (const field2 of requiredBriefFields) {
          if (!Array.isArray(raw[field2])) issues.push({
            code: "brief_contract",
            taskId: task.id,
            path: `rootTask.result.brief.${field2}`,
            message: sourceText("mustBeAnArrayDirectlyUnderBriefAlongside", { value1: field2 })
          });
          else raw[field2].forEach((item, index) => {
            if (!item || typeof item !== "object" || Array.isArray(item)) issues.push({
              code: "brief_contract",
              taskId: task.id,
              path: `rootTask.result.brief.${field2}[${index}]`,
              message: sourceText("eachEntryInMustBeAnObjectPreserve", { value1: field2 })
            });
          });
        }
        if (Array.isArray(raw.director_shot_plan)) raw.director_shot_plan.forEach((item, index) => {
          if (item && typeof item === "object" && !Array.isArray(item)) {
            const requirements = item.must_see_requirements;
            if (Array.isArray(requirements)) requirements.forEach((value, requirementIndex) => {
              if (!value || typeof value !== "object" || Array.isArray(value)) issues.push({
                code: "brief_contract",
                taskId: task.id,
                path: `rootTask.result.brief.director_shot_plan[${index}].must_see_requirements[${requirementIndex}]`,
                message: sourceText("eachMustSeeRequirementsEntryMustBeAn")
              });
            });
          }
        });
        if (issues.length) return { ok: false, issues };
      }
      return fail2("brief_contract", "\u5BFC\u6F14\u6839\u5361\u987B\u63D0\u4EA4\u5B8C\u6574 crew-brief/v3\uFF1B\u6838\u5BF9 schema\u3001task_kind\u3001format_mode\u3001\u90E8\u95E8\u679A\u4E3E\u53CA\u5404\u8868\u6761\u76EE\u7C7B\u578B", "rootTask.result.brief");
    }
    if (brief.brief_id !== task.id) brief.brief_id = task.id;
    validateBrief(brief, issues, task.id);
    validateRootTask(brief, tasksById, issues);
    let map = metadata.department_task_map;
    if (!map || typeof map !== "object" || Array.isArray(map)) {
      const children = tasks.filter((child) => departmentLinked(child, task.id, tasks, brief.creative_workflow === CREATIVE_WORKFLOW) && ["cinematographer", "gaffer", "production-designer"].includes(child.assignee || ""));
      if (children.length > 0) {
        metadata.department_task_map = Object.fromEntries(children.map((child) => [child.assignee, child.id]));
        map = metadata.department_task_map;
      }
    }
    if (!map || typeof map !== "object" || Array.isArray(map)) {
      return fail2("root_department_task_map", "\u987B\u767B\u8BB0\u672C\u8F6E\u771F\u5B9E\u90E8\u95E8\u4EFB\u52A1", "metadata.department_task_map");
    }
    const entries = Object.entries(map);
    if (entries.length !== brief.required_departments.length || entries.some(([role]) => !brief.required_departments.includes(role))) {
      return fail2("root_department_task_map", "department_task_map \u53EA\u80FD\u5305\u542B required_departments\uFF1B\u6700\u7EC8\u5408\u6210 id \u653E\u5728 final_task_id", "metadata.department_task_map");
    }
    for (const [role, id] of entries) {
      const child = typeof id === "string" ? tasksById.get(id) : null;
      if (!child || child.assignee !== role || !departmentLinked(child, task.id, tasks, brief.creative_workflow === CREATIVE_WORKFLOW)) {
        issues.push({ code: "department_root_link", path: `metadata.department_task_map.${role}`, message: sourceText("departmentsMustBeActualDirectChildrenOfThis"), taskId: task.id });
      } else issues.push(...validateDispatchFreshness(brief, child));
    }
    const expectedParents = entries.filter(([role]) => brief.task_kind !== "video_prompt" || role !== "production-designer").map(([, id]) => id);
    const finals = tasks.filter((item) => item.assignee === creativeFinalAssignee(item.body) && isCrewFinalSynthesisTask(item) && item.parents?.length === expectedParents.length && item.parents.every((id) => expectedParents.includes(id)));
    if (finals.length !== 1 || metadata.final_task_id && metadata.final_task_id !== finals[0]?.id) {
      issues.push({ code: "root_final_task", path: "metadata.final_task_id", message: sourceText("createOneFinalAssemblyCardDependingOnThis"), taskId: task.id });
    } else metadata.final_task_id = finals[0].id;
  } else if (task.assignee === "cinematographer" || task.assignee === "gaffer") {
    if (!String(result.schema || "").endsWith("-handoff/v2")) return fail2("handoff_schema", "\u90E8\u95E8\u5361\u987B\u63D0\u4EA4\u672C\u5C97\u4F4D handoff/v2");
    const root2 = tasksById.get(String(result.root_task_id || ""));
    const raw = root2 && briefRecord(root2);
    const brief = raw && normalizeBrief(raw);
    if (!brief || !root2) return fail2("brief_contract", "\u7F3A\u5C11\u7236\u7EA7\u5BFC\u6F14 brief\uFF0C\u505C\u6B62\u4FEE\u8865\u5E76\u62A5\u544A\u5BFC\u6F14", "parent.root_task_id");
    validateBrief(brief, issues, root2.id);
    validateRootTask(brief, tasksById, issues);
    if (deliveryIssues(issues, brief.delivery_policy === DELIVERY_FIRST).length) return { ok: false, issues };
    if (!departmentLinked(task, root2.id, tasks, brief.creative_workflow === CREATIVE_WORKFLOW)) return fail2("department_root_link", "\u90E8\u95E8\u53EA\u80FD\u76F4\u63A5\u4F9D\u8D56\u5F53\u524D brief \u6839\u5361", "task.parents");
    if (brief.creative_workflow !== CREATIVE_WORKFLOW) {
      validateDepartmentHandoff({
        task,
        result,
        brief,
        department: task.assignee,
        expectedSchema: creativeSchema(task.assignee, brief),
        issues
      });
    }
  }
  const errors = deliveryIssues(issues, deliveryFirst);
  if (errors.length) return { ok: false, issues: errors };
  if (deliveryFirst) {
    const warnings = issues.filter((issue2) => issue2.severity === "warning");
    metadata.delivery_warnings = [...Array.isArray(metadata.delivery_warnings) ? metadata.delivery_warnings : [], ...warnings];
    if (result.schema === "final-video-prompts/v2" || result.schema === "final-video-prompts/v3") {
      result.delivery_warnings = [.../* @__PURE__ */ new Set([
        ...Array.isArray(result.delivery_warnings) ? result.delivery_warnings.filter((value) => typeof value === "string") : [],
        ...warnings.map((issue2) => `${issue2.path}\uFF1A${issue2.message}`)
      ])];
    }
  }
  return { ok: true, result, metadata };
}

// electron/kanban/crewSubmissionCli.ts
try {
  const input = JSON.parse(import_node_fs2.default.readFileSync(0, "utf8"));
  if (input?.mode === "validate_prompt_unit") {
    const issues = validateVideoPromptUnit({
      prompt: typeof input.prompt === "string" ? input.prompt : "",
      schema: input.schema === "final-video-prompts/v2" ? "final-video-prompts/v2" : "final-video-prompts/v3",
      durationSeconds: Number(input.durationSeconds) || 0,
      ...input.targetDurationSeconds !== void 0 ? { targetDurationSeconds: input.targetDurationSeconds } : {},
      shotIds: Array.isArray(input.shotIds) ? input.shotIds.filter((id) => typeof id === "string") : [],
      audibleSpeakers: Array.isArray(input.audibleSpeakers) ? input.audibleSpeakers.filter((id) => typeof id === "string") : [],
      referenceAssets: Array.isArray(input.referenceAssets) && input.referenceAssets.length > 0 ? input.referenceAssets : void 0,
      taskId: typeof input.taskId === "string" ? input.taskId : "save-unit",
      structuredTiming: input.structuredTiming === true
    });
    const blocking = issues.filter((i) => i.severity !== "warning" && i.code !== "video_unit_context_leak" && i.code !== "video_prompt_context_required");
    process.stdout.write(JSON.stringify({ ok: blocking.length === 0, issues: blocking }));
  } else {
    process.stdout.write(JSON.stringify(validateCrewSubmission(input)));
  }
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, issues: [{
    code: "submission_system",
    category: "system",
    path: "submission",
    message: error instanceof Error ? error.message : sourceText("deliveryChecksUnavailable")
  }] }));
  process.exitCode = 1;
}
