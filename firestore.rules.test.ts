import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isIOSUserAgent,
  isStandaloneDisplayMode,
  resolveInstallState,
} from './src/utils/pwa';
import {
  buildActivityNotificationPayload,
  buildCallNotificationPayload,
  buildDeepLinkUrl,
  buildDmNotificationPayload,
  computeTotalUnreadBadgeCount,
  parseDeepLinkSearch,
  resolveNotificationIconUrl,
  shouldShowActivitySystemNotification,
  shouldShowCallSystemNotification,
  shouldShowDmSystemNotification,
} from './src/utils/pwaNotifications';
import {
  OutgoingIceCandidateQueue,
  buildCallId,
  buildDeletedLastMessageMeta,
  canStartCallWithUser,
  canTransitionCallStatus,
  formatCallDuration,
  isActiveCallStatus,
  isRingingCallFresh,
  isTerminalCallStatus,
  isValidCallSdpPayload,
  removeConversationFromLocalState,
  removeMessageFromLocalState,
  validateCallIceCandidateInput,
} from './src/utils/callSignaling';
import {
  DEFAULT_STUN_ICE_SERVERS,
  isValidPushSubscriptionInput,
  normalizeIceServers,
  sanitizePushTargetUrl,
  sanitizeWebPushPayload,
  urlBase64ToUint8Array,
} from './src/utils/webPushHelpers';
import { reconcileCheckedPostLikes } from './src/utils/likePersistence';
import {
  getNotificationToneSequence,
  shouldTriggerNotificationChime,
} from './src/utils/notificationSound';
import {
  BLUEPRINT_LIMITS,
  buildBlockId,
  buildBookmarkId,
  buildConversationId,
  buildFollowId,
  buildFollowRequestId,
  formatRelativeArabicTime,
  isSafeDmAttachmentUrl,
  isSafeMediaOrPresetUrl,
  isSafeRasterDataUrl,
  isValidChatWallpaper,
  isValidId,
  isValidWebsiteUrl,
  normalizeWebsiteUrl,
  sanitizeInterests,
  sanitizeUsername,
  validateCommentInput,
  validateMessageInput,
  validatePostInput,
  validateProfileInput,
  validateStoryInput,
} from './src/utils/validation';
import {
  MAX_RAW_IMAGE_BYTES,
  computeCoverCropRect,
  validateRawImageFile,
} from './src/utils/imageUpload';
import {
  MAX_CHAT_FILE_BYTES,
  MAX_POST_MEDIA_BYTES,
  MAX_VIDEO_DURATION_SECONDS,
  buildAttachmentDownloadUrl,
  clampTrimBounds,
  classifyChatAttachmentFile,
  classifyPostMediaFile,
  formatChatFileSize,
  formatFileSizeMB,
  formatMediaDuration,
  resolvePostAspectClass,
  resolvePostFilterCss,
  resolvePostVideoContainerClass,
  sanitizeDownloadFilename,
  validateChatAttachmentFile,
  validatePostMediaFile,
  validateVideoDurationSeconds,
} from './src/utils/mediaUpload';
import {
  CHAT_WALLPAPER_PRESETS,
  buildConversationLastMessagePreview,
  resolveConversationWallpaper,
} from './src/utils/chatThemes';
import {
  ZOOM_MAX,
  ZOOM_MIN,
  buildCanvasFilterString,
  clampPanFraction,
  clampZoom,
  computeBaseCoverScale,
  nextZoomStep,
  rotateLeft90,
  rotateRight90,
} from './src/utils/imageEditorMath';
import {
  formatWebsiteLabel,
  orderProfilePosts,
  resolveAccentOption,
  resolveAvatarWrapperRadius,
  resolveCoverOverlayClass,
  resolveCoverPresentation,
} from './src/utils/profileTheme';
import {
  canMessageUser,
  canViewUserContent,
  filterPosts,
  filterUsers,
  getActiveStoryAuthorIds,
  getConversationUnreadCount,
  getOtherParticipantId,
  getTotalUnreadMessagesCount,
  groupActiveStoriesByAuthor,
  groupCommentsByParent,
  isBlockedEitherWay,
  isConnectedWithUser,
  toggleSetItem,
} from './src/utils/socialLogic';
import { TRANSLATIONS, formatRelativeLocalizedTime } from './src/i18n/translations';
import {
  FOUNDER_EMAIL,
  canFounderDeleteAccount,
  canFounderEditAccount,
  isFounderCloudIdentity,
  resolveEarliestUserUid,
  resolveIsFounderAccount,
} from './src/utils/founder';
import {
  createInitialLocalState,
  getLocalBlockedByMeSet,
  getLocalBlockedMeSet,
  normalizeLocalUsersFounder,
  removeUserFromLocalState,
} from './src/services/localStore';
import {
  SlidingWindowRateLimiter,
  TtlLruCache,
  mergeUniqueByIdDescending,
  mergeUsersByUid,
} from './src/utils/scaleUtils';
import {
  ALLOWED_NOTIFICATION_TYPES,
  NOTIFICATION_PREVIEW_MAX,
  buildLocalNotification,
  buildNewPostNotificationPreview,
  countUnreadNotifications,
  filterAndSortNotifications,
  isAllowedActivityNotificationType,
  sanitizeNotificationPreview,
} from './src/utils/notifications';
import type {
  AppNotification,
  DirectConversation,
  DirectMessage,
  PostComment,
  SocialPost,
  StoryItem,
  UserProfile,
} from './src/types/social';

test('ID validation guards against invalid characters and oversized IDs', () => {
  assert.equal(isValidId('user_123-abc'), true);
  assert.equal(isValidId(''), false);
  assert.equal(isValidId('bad$id'), false);
  assert.equal(isValidId('x'.repeat(BLUEPRINT_LIMITS.ID_MAX + 1)), false);
});

test('Profile validation enforces blueprint bounds and username pattern across languages', () => {
  assert.equal(
    validateProfileInput({
      displayName: 'طارق المنصور',
      username: 'tariq_dev',
      bio: 'مهندس برمجيات ومحب للتصميم العربي.',
      avatarUrl: '/src/assets/images/avatar_creator_one_1796853321278.jpg',
      coverUrl: 'gradient:sky',
      headline: 'مصمم منتجات رقمية',
      location: 'الرياض، السعودية',
      website: 'https://midar.app',
      accentColor: 'emerald',
      interests: ['تصميم واجهات', 'التصوير'],
      layoutMode: 'grid',
    }).valid,
    true
  );

  assert.equal(
    validateProfileInput({
      displayName: 'طارق',
      username: 'tariq_dev',
      bio: '',
      avatarUrl: 'javascript:alert(1)',
    }).valid,
    false
  );

  assert.equal(
    validateProfileInput({
      displayName: 'طارق',
      username: 'tariq_dev',
      bio: '',
      avatarUrl: '',
      website: 'ftp://bad.example.com',
    }).valid,
    false
  );

  const frErr = validateProfileInput({
    displayName: 'A',
    username: 'tariq_dev',
    bio: '',
    avatarUrl: '',
  }, 'fr');
  assert.equal(frErr.valid, false);
  assert.equal(frErr.error, TRANSLATIONS.fr.validation.displayNameLength);

  const enErr = validateProfileInput({
    displayName: 'Tariq',
    username: 'طارق!',
    bio: '',
    avatarUrl: '',
  }, 'en');
  assert.equal(enErr.valid, false);
  assert.equal(enErr.error, TRANSLATIONS.en.validation.usernameInvalid);

  assert.equal(
    validateProfileInput({
      displayName: 'طارق',
      username: 'tariq_dev',
      bio: 'أ'.repeat(241),
      avatarUrl: '',
    }).valid,
    false
  );
});

test('Post, comment, and message validation reject empty or oversized payloads (Dirty Dozen)', () => {
  assert.equal(validatePostInput({ content: '', topic: 'عام' }).valid, false);
  assert.equal(validatePostInput({ content: 'أ'.repeat(1001), topic: 'عام' }).valid, false);
  assert.equal(validatePostInput({ content: 'منشور جديد', topic: 'تصنيف_وهمي' }).valid, false);
  assert.equal(validatePostInput({ content: 'تجربة نشر فكرة جديدة مع المجتمع', topic: 'تقنية' }).valid, true);

  assert.equal(validateCommentInput('').valid, false);
  assert.equal(validateCommentInput('ب'.repeat(501)).valid, false);
  assert.equal(validateCommentInput('فكرة رائعة!').valid, true);

  assert.equal(validateMessageInput('   ').valid, false);
  assert.equal(validateMessageInput('ج'.repeat(1001)).valid, false);
  assert.equal(validateMessageInput('أهلاً بك، كيف حالك؟').valid, true);
});

test('Initial local state starts clean with zero fake accounts or posts', () => {
  const clean = createInitialLocalState();
  assert.equal(clean.currentUser, null);
  assert.equal(clean.users.length, 0);
  assert.equal(clean.posts.length, 0);
  assert.equal(clean.conversations.length, 0);
});

test('Deterministic relationship IDs and username sanitization', () => {
  assert.equal(sanitizeUsername('@Tariq.Dev!'), 'tariq_dev_');
  assert.equal(buildConversationId('uid_b', 'uid_a'), 'uid_a_uid_b');
  assert.equal(buildConversationId('uid_a', 'uid_b'), 'uid_a_uid_b');
  assert.equal(buildFollowId('u1', 'u2'), 'u1_u2');
  assert.equal(buildBookmarkId('u1', 'p1'), 'u1_p1');
  assert.equal(getOtherParticipantId(['u1', 'u2'], 'u1'), 'u2');
});

test('Feed filtering by topic, search query, and bookmarks works deterministically', () => {
  const posts: SocialPost[] = [
    {
      id: 'p1',
      authorId: 'u1',
      authorName: 'ليلى',
      authorUsername: 'layla',
      authorAvatar: '',
      content: 'تصميم واجهات عربية حديثة',
      topic: 'تصميم',
      imageUrl: '',
      visibility: 'public',
      likesCount: 4,
      commentsCount: 1,
      createdAtMs: 1000,
      updatedAtMs: 1000,
    },
    {
      id: 'p2',
      authorId: 'u2',
      authorName: 'كريم',
      authorUsername: 'karim',
      authorAvatar: '',
      content: 'نقاش حول هندسة البرمجيات',
      topic: 'تقنية',
      imageUrl: '',
      visibility: 'public',
      likesCount: 9,
      commentsCount: 2,
      createdAtMs: 2000,
      updatedAtMs: 2000,
    },
  ];

  assert.deepEqual(
    filterPosts(posts, { topic: 'الكل' }).map((p) => p.id),
    ['p2', 'p1']
  );
  assert.deepEqual(
    filterPosts(posts, { topic: 'تصميم' }).map((p) => p.id),
    ['p1']
  );
  assert.deepEqual(
    filterPosts(posts, { query: 'هندسة' }).map((p) => p.id),
    ['p2']
  );
  assert.deepEqual(
    filterPosts(posts, { onlyBookmarked: true, bookmarkedIds: new Set(['p1']) }).map((p) => p.id),
    ['p1']
  );

  assert.deepEqual(
    orderProfilePosts(posts, 'p2').map((p) => p.id),
    ['p2', 'p1']
  );
});

test('Profile customization helpers resolve covers, accents, URLs, and interests cleanly', () => {
  const grad = resolveCoverPresentation('gradient:sunset');
  assert.equal(grad.kind, 'gradient');
  const img = resolveCoverPresentation('/src/assets/images/cover_desert_dunes_1796855243085.jpg');
  assert.equal(img.kind, 'image');

  assert.equal(resolveAccentOption('violet').id, 'violet');
  assert.equal(resolveAccentOption(undefined).id, 'default');

  assert.equal(normalizeWebsiteUrl('midar.design'), 'https://midar.design');
  assert.equal(isValidWebsiteUrl('https://midar.design'), true);
  assert.equal(formatWebsiteLabel('https://www.midar.design/'), 'midar.design');

  const interests = sanitizeInterests(['  Design  ', 'design', 'AI', 'Photo', 'Type', 'Code', 'Art', 'Extra']);
  assert.equal(interests.length, 6);
  assert.deepEqual(interests, ['Design', 'AI', 'Photo', 'Type', 'Code', 'Art']);
});

test('User filtering, set toggle, and localized relative timestamps (ar, fr, en)', () => {
  const users: UserProfile[] = [
    {
      uid: 'u1',
      displayName: 'ليلى حسن',
      username: 'layla_art',
      bio: 'مصممة منتجات',
      avatarUrl: '',
      visibility: 'public',
      followersCount: 10,
      followingCount: 5,
      postsCount: 2,
      createdAtMs: 1000,
      updatedAtMs: 1000,
    },
    {
      uid: 'u2',
      displayName: 'عمر خالد',
      username: 'omar_code',
      bio: 'مطور ويب',
      avatarUrl: '',
      visibility: 'public',
      followersCount: 12,
      followingCount: 4,
      postsCount: 3,
      createdAtMs: 1000,
      updatedAtMs: 1000,
    },
  ];

  assert.equal(filterUsers(users, 'مصممة', 'u2').length, 1);
  assert.equal(filterUsers(users, '', 'u2').length, 1);

  const s = toggleSetItem(new Set(['a']), 'b');
  assert.equal(s.has('b'), true);
  assert.equal(toggleSetItem(s, 'a').has('a'), false);

  const now = 1_700_000_000_000;
  assert.equal(formatRelativeArabicTime(now - 10_000, now), 'الآن');
  assert.equal(formatRelativeLocalizedTime(now - 180_000, 'ar', now), 'منذ 3 دقائق');
  assert.equal(formatRelativeLocalizedTime(now - 180_000, 'fr', now), 'Il y a 3 min');
  assert.equal(formatRelativeLocalizedTime(now - 180_000, 'en', now), '3m ago');
});

test('Settings modal exposes light, light orange, and dark themes in all languages', () => {
  for (const lang of ['ar', 'fr', 'en'] as const) {
    const s = TRANSLATIONS[lang].settingsModal;
    assert.ok(s.themeLight.length > 0);
    assert.ok(s.themeOrange.length > 0);
    assert.ok(s.themeDark.length > 0);
  }
});

test('Uploaded raster data URLs and raw file checks allow safe images and block SVG/XSS/oversized payloads', () => {
  const validJpegDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  const validPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const maliciousSvg = 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+';
  const maliciousHtml = 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==';

  assert.equal(isSafeRasterDataUrl(validJpegDataUrl), true);
  assert.equal(isSafeRasterDataUrl(validPngDataUrl), true);
  assert.equal(isSafeRasterDataUrl(maliciousSvg), false);
  assert.equal(isSafeRasterDataUrl(maliciousHtml), false);

  assert.equal(isSafeMediaOrPresetUrl(validJpegDataUrl), true);
  assert.equal(isSafeMediaOrPresetUrl(maliciousSvg), false);

  assert.equal(
    validateProfileInput({
      displayName: 'سارة',
      username: 'sara_m',
      bio: '',
      avatarUrl: validJpegDataUrl,
      coverUrl: validPngDataUrl,
    }).valid,
    true
  );

  assert.equal(
    validateProfileInput({
      displayName: 'سارة',
      username: 'sara_m',
      bio: '',
      avatarUrl: maliciousSvg,
    }).valid,
    false
  );

  assert.equal(
    validateProfileInput({
      displayName: 'سارة',
      username: 'sara_m',
      bio: '',
      avatarUrl: `data:image/jpeg;base64,${'A'.repeat(BLUEPRINT_LIMITS.AVATAR_DATA_URL_MAX)}`,
    }).valid,
    false
  );

  assert.equal(validateRawImageFile({ name: 'photo.jpg', type: 'image/jpeg', size: 2048 }, 'ar').valid, true);
  assert.equal(validateRawImageFile({ name: 'icon.svg', type: 'image/svg+xml', size: 1024 }, 'en').valid, false);
  assert.equal(validateRawImageFile({ name: 'doc.pdf', type: 'application/pdf', size: 2048 }, 'fr').valid, false);
  assert.equal(
    validateRawImageFile({ name: 'huge.png', type: 'image/png', size: MAX_RAW_IMAGE_BYTES + 1 }, 'ar').valid,
    false
  );

  const squareFromWide = computeCoverCropRect(1600, 800, 224, 224);
  assert.deepEqual(squareFromWide, { sx: 400, sy: 0, sWidth: 800, sHeight: 800 });

  const bannerFromPortrait = computeCoverCropRect(960, 1200, 960, 360);
  assert.deepEqual(bannerFromPortrait, { sx: 0, sy: 420, sWidth: 960, sHeight: 360 });
});

test('Image editor zoom, pan clamp, rotation, and filter builder behave deterministically', () => {
  assert.equal(clampZoom(0.2), ZOOM_MIN);
  assert.equal(clampZoom(9.9), ZOOM_MAX);
  assert.equal(clampZoom(1.456), 1.46);
  assert.equal(nextZoomStep(1.0, 0.25), 1.25);
  assert.equal(nextZoomStep(1.0, -0.5), ZOOM_MIN);

  assert.equal(rotateRight90(270), 0);
  assert.equal(rotateLeft90(0), 270);

  // Landscape 1600x800 in 240x240 frame covers height (240/800 = 0.3), rotated 90deg covers width (240/800 = 0.3)
  assert.equal(computeBaseCoverScale(1600, 800, 240, 240, 0), 0.3);
  assert.equal(computeBaseCoverScale(1600, 800, 240, 240, 90), 0.3);

  // Pan clamping prevents dragging image completely off-canvas while allowing movement when zoomed
  const zoomedOutPan = clampPanFraction(5, -5, 800, 800, 240, 240, 1.0, 0);
  assert.ok(zoomedOutPan.panX <= 0.45 && zoomedOutPan.panX >= 0.1);
  assert.ok(zoomedOutPan.panY >= -0.45 && zoomedOutPan.panY <= -0.1);

  const zoomedInPan = clampPanFraction(1.2, 0.5, 800, 800, 240, 240, 3.0, 0);
  assert.ok(zoomedInPan.panX > 0.8 && zoomedInPan.panX <= 1.2);
  assert.equal(zoomedInPan.panY, 0.5);

  const bwFilter = buildCanvasFilterString({
    filter: 'bw',
    brightness: 110,
    contrast: 100,
    saturation: 100,
  });
  assert.ok(bwFilter.includes('grayscale(1)'));
  assert.ok(bwFilter.includes('brightness(1.10)'));
});

test('Comprehensive profile customization fields validate cleanly across themes and shapes', () => {
  assert.equal(
    validateProfileInput({
      displayName: 'نورة القحطاني',
      username: 'noura_design',
      bio: 'مصممة منتجات وتجارب تفاعلية.',
      avatarUrl: '',
      statusNote: 'متاح للتعاون',
      avatarShape: 'rounded',
      coverOverlay: 'deep',
    }).valid,
    true
  );

  assert.equal(
    validateProfileInput({
      displayName: 'نورة القحطاني',
      username: 'noura_design',
      bio: '',
      avatarUrl: '',
      statusNote: 'ن'.repeat(41),
    }).valid,
    false
  );

  assert.equal(resolveAvatarWrapperRadius('rounded'), 'rounded-2xl');
  assert.equal(resolveAvatarWrapperRadius('circle'), 'rounded-full');
  assert.ok(resolveCoverOverlayClass('deep').includes('75'));
  assert.ok(resolveCoverOverlayClass('clear').includes('25'));
});

test('Post media file checks enforce 200 MB cap and block unsafe/unsupported formats', () => {
  assert.equal(MAX_POST_MEDIA_BYTES, 200 * 1024 * 1024);
  assert.equal(MAX_VIDEO_DURATION_SECONDS, 300);

  assert.deepEqual(classifyPostMediaFile({ name: 'clip.mp4', type: 'video/mp4; codecs="avc1"' }), {
    kind: 'video',
    normalizedMime: 'video/mp4',
  });
  assert.deepEqual(classifyPostMediaFile({ name: 'shot.JPG', type: '' }), {
    kind: 'image',
    normalizedMime: 'image/jpeg',
  });
  assert.equal(classifyPostMediaFile({ name: 'vector.svg', type: 'image/svg+xml' }).kind, 'unsupported');
  assert.equal(classifyPostMediaFile({ name: 'vector.svg', type: '' }).kind, 'unsupported');

  assert.equal(
    validatePostMediaFile({ name: 'ok.mp4', type: 'video/mp4', size: MAX_POST_MEDIA_BYTES }, 'ar').valid,
    true
  );
  assert.equal(
    validatePostMediaFile({ name: 'huge.mp4', type: 'video/mp4', size: MAX_POST_MEDIA_BYTES + 1 }, 'ar').valid,
    false
  );
  assert.equal(
    validatePostMediaFile({ name: 'empty.png', type: 'image/png', size: 0 }, 'en').valid,
    false
  );
  assert.equal(
    validatePostMediaFile({ name: 'bad.html', type: 'text/html', size: 512 }, 'fr').valid,
    false
  );
});

test('Video duration <= 5 minutes, trim bounds, formatting, and customization helpers work accurately', () => {
  assert.equal(validateVideoDurationSeconds(300, 'ar').valid, true);
  assert.equal(validateVideoDurationSeconds(0.5, 'en').valid, true);
  assert.equal(validateVideoDurationSeconds(300.1, 'ar').valid, false);
  assert.equal(validateVideoDurationSeconds(0, 'ar').valid, false);
  assert.equal(validateVideoDurationSeconds(Number.NaN, 'fr').valid, false);

  assert.deepEqual(clampTrimBounds(5, 45, 60), { startSec: 5, endSec: 45 });
  assert.deepEqual(clampTrimBounds(-10, 999, 120), { startSec: 0, endSec: 120 });
  assert.deepEqual(clampTrimBounds(50, 20, 90), { startSec: 50, endSec: 50 });
  assert.deepEqual(clampTrimBounds(0, 0, 180), { startSec: 0, endSec: 180 });

  assert.equal(formatMediaDuration(0), '00:00');
  assert.equal(formatMediaDuration(75), '01:15');
  assert.equal(formatMediaDuration(300), '05:00');
  assert.equal(formatFileSizeMB(10 * 1024 * 1024, 'en'), '10 MB');

  assert.equal(resolvePostAspectClass('square'), 'aspect-square object-cover');
  assert.equal(resolvePostVideoContainerClass('landscape'), 'aspect-video');
  assert.equal(resolvePostFilterCss('original'), undefined);
  assert.ok(resolvePostFilterCss('vivid')?.includes('saturate'));
});

test('Post validation accepts server-hosted /api/media posts with optional caption and rejects invalid media/duration', () => {
  const validVideoUrl = '/api/media/550e8400-e29b-41d4-a716-446655440000.mp4';
  const validPhotoUrl = '/api/media/550e8400-e29b-41d4-a716-446655440001.jpg';
  const validPosterDataUrl =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

  assert.equal(
    isSafeMediaOrPresetUrl(validVideoUrl),
    true
  );
  assert.equal(
    isSafeMediaOrPresetUrl('/api/media/../../etc/passwd.mp4'),
    false
  );

  // Caption is optional when media is attached
  assert.equal(
    validatePostInput({
      content: '',
      topic: 'إبداع',
      mediaType: 'video',
      videoUrl: validVideoUrl,
      videoPosterUrl: validPosterDataUrl,
      mediaDurationSec: 299.5,
      mediaAspect: 'portrait',
      mediaFilter: 'warm',
      mediaTrimStartSec: 2,
      mediaTrimEndSec: 120,
    }).valid,
    true
  );

  assert.equal(
    validatePostInput({
      content: '   ',
      topic: 'عام',
      mediaType: 'image',
      imageUrl: validPhotoUrl,
      mediaAspect: 'square',
      mediaFilter: 'bw',
    }).valid,
    true
  );

  // Reject over 5 minutes or reversed trim bounds or inline SVG / raw data video/image URLs
  assert.equal(
    validatePostInput({
      content: 'فيديو طويل',
      topic: 'عام',
      mediaType: 'video',
      videoUrl: validVideoUrl,
      mediaDurationSec: 301,
    }).valid,
    false
  );
  assert.equal(
    validatePostInput({
      content: 'قص معكوس',
      topic: 'عام',
      mediaType: 'video',
      videoUrl: validVideoUrl,
      mediaDurationSec: 60,
      mediaTrimStartSec: 30,
      mediaTrimEndSec: 10,
    }).valid,
    false
  );
  assert.equal(
    validatePostInput({
      content: 'صورة مضمنة غير مسموحة',
      topic: 'عام',
      imageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    }).valid,
    false
  );
});

test('Private account connection gating controls content visibility and messaging', () => {
  const following = new Set(['alice']);
  const followers = new Set(['bob']);

  assert.equal(isConnectedWithUser('me', 'me', following, followers), true);
  assert.equal(isConnectedWithUser('me', 'alice', following, followers), true);
  assert.equal(isConnectedWithUser('me', 'bob', following, followers), true);
  assert.equal(isConnectedWithUser('me', 'stranger', following, followers), false);
  assert.equal(isConnectedWithUser(null, 'alice', following, followers), false);

  assert.equal(canViewUserContent(null, 'public', 'stranger', following, followers), true);
  assert.equal(canViewUserContent('me', 'private', 'stranger', following, followers), false);
  assert.equal(canViewUserContent('me', 'private', 'alice', following, followers), true);
  assert.equal(canViewUserContent('me', 'private', 'bob', following, followers), true);
  assert.equal(canViewUserContent('me', 'private', 'me', following, followers), true);

  assert.equal(
    canMessageUser('me', { uid: 'stranger', visibility: 'private' }, following, followers),
    false
  );
  assert.equal(
    canMessageUser('me', { uid: 'alice', visibility: 'private' }, following, followers),
    true
  );
  assert.equal(
    canMessageUser('me', { uid: 'bob', visibility: 'private' }, following, followers),
    true
  );
  assert.equal(
    canMessageUser('me', { uid: 'stranger', visibility: 'public' }, following, followers),
    true
  );
  assert.equal(buildFollowRequestId('req_1', 'target_2'), 'req_1_target_2');
});

test('Stories validation, 24h expiry filtering, and private visibility grouping', () => {
  const now = 1_750_000_000_000;
  const validPhoto = '/api/media/550e8400-e29b-41d4-a716-446655440002.jpg';

  assert.equal(
    validateStoryInput({ mediaType: 'image', mediaUrl: validPhoto, caption: 'لحظة جميلة' }).valid,
    true
  );
  assert.equal(
    validateStoryInput({ mediaType: 'image', mediaUrl: 'javascript:alert(1)' }).valid,
    false
  );
  assert.equal(
    validateStoryInput({ mediaType: 'video', mediaUrl: validPhoto, durationSec: 305 }).valid,
    false
  );

  const stories: StoryItem[] = [
    {
      id: 'st_expired',
      authorId: 'u_pub',
      authorName: 'سامي',
      authorUsername: 'sami',
      authorAvatar: '',
      mediaType: 'image',
      mediaUrl: validPhoto,
      visibility: 'public',
      createdAtMs: now - 90_000_000,
      expiresAtMs: now - 1000,
    },
    {
      id: 'st_priv_stranger',
      authorId: 'u_priv_stranger',
      authorName: 'حساب خاص',
      authorUsername: 'priv_stranger',
      authorAvatar: '',
      mediaType: 'image',
      mediaUrl: validPhoto,
      visibility: 'private',
      createdAtMs: now - 5000,
      expiresAtMs: now + 50_000_000,
    },
    {
      id: 'st_priv_follower',
      authorId: 'u_priv_follower',
      authorName: 'متابع خاص',
      authorUsername: 'priv_follower',
      authorAvatar: '',
      mediaType: 'image',
      mediaUrl: validPhoto,
      visibility: 'private',
      createdAtMs: now - 4000,
      expiresAtMs: now + 50_000_000,
    },
    {
      id: 'st_mine',
      authorId: 'me',
      authorName: 'أنا',
      authorUsername: 'me',
      authorAvatar: '',
      mediaType: 'image',
      mediaUrl: validPhoto,
      visibility: 'private',
      createdAtMs: now - 3000,
      expiresAtMs: now + 50_000_000,
    },
  ];

  const groups = groupActiveStoriesByAuthor(
    stories,
    'me',
    new Set(),
    new Set(['u_priv_follower']),
    new Map(),
    now
  );

  assert.deepEqual(
    groups.map((g) => g.authorId),
    ['me', 'u_priv_follower']
  );
});

test('Comments support attached photos (even without text) and parent-reply grouping', () => {
  const validPhoto = '/api/media/550e8400-e29b-41d4-a716-446655440003.png';

  assert.equal(validateCommentInput({ content: '', imageUrl: validPhoto }).valid, true);
  assert.equal(validateCommentInput({ content: '', imageUrl: 'javascript:alert(1)' }).valid, false);
  assert.equal(
    validateCommentInput({
      content: 'شكراً لك',
      parentCommentId: 'c1',
      replyToName: 'ليلى',
    }).valid,
    true
  );

  const comments: PostComment[] = [
    {
      id: 'c1',
      postId: 'p1',
      authorId: 'u1',
      authorName: 'ليلى',
      authorUsername: 'layla',
      authorAvatar: '',
      content: 'تعليق رئيسي',
      createdAtMs: 1000,
    },
    {
      id: 'c2',
      postId: 'p1',
      authorId: 'u2',
      authorName: 'كريم',
      authorUsername: 'karim',
      authorAvatar: '',
      content: 'رد على ليلى',
      parentCommentId: 'c1',
      replyToName: 'ليلى',
      imageUrl: validPhoto,
      createdAtMs: 2000,
    },
    {
      id: 'c3',
      postId: 'p1',
      authorId: 'u3',
      authorName: 'عمر',
      authorUsername: 'omar',
      authorAvatar: '',
      content: 'تعليق ثانٍ',
      createdAtMs: 1500,
    },
  ];

  const threads = groupCommentsByParent(comments);
  assert.equal(threads.length, 2);
  assert.equal(threads[0].root.id, 'c1');
  assert.equal(threads[0].replies.length, 1);
  assert.equal(threads[0].replies[0].id, 'c2');
  assert.equal(threads[0].replies[0].imageUrl, validPhoto);
  assert.equal(threads[1].root.id, 'c3');
});

test('Irreversible delete warnings exist in Arabic, French, and English', () => {
  for (const lang of ['ar', 'fr', 'en'] as const) {
    const dc = TRANSLATIONS[lang].deleteConfirm;
    assert.ok(dc.titlePost.length > 0);
    assert.ok(dc.titleStory.length > 0);
    assert.ok(dc.warningPost.length > 0);
    assert.ok(dc.warningStory.length > 0);
    assert.ok(dc.irreversibleNotice.length > 0);
    assert.ok(dc.confirmBtn.length > 0);
    assert.ok(dc.cancelBtn.length > 0);
  }
});

test('SlidingWindowRateLimiter enforces per-key quota, window reset, and bounded buckets', () => {
  const limiter = new SlidingWindowRateLimiter({
    maxRequests: 3,
    windowMs: 10_000,
    maxBuckets: 100,
  });

  const t0 = 1_000_000;
  assert.equal(limiter.consume('ip1', t0).allowed, true);
  assert.equal(limiter.consume('ip1', t0 + 100).allowed, true);
  assert.equal(limiter.consume('ip1', t0 + 200).allowed, true);

  const blocked = limiter.consume('ip1', t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSec >= 1);

  // Separate user/IP has independent quota
  assert.equal(limiter.consume('ip2', t0 + 300).allowed, true);

  // Two full windows later, previous count decays completely
  assert.equal(limiter.consume('ip1', t0 + 25_000).allowed, true);
});

test('TtlLruCache expires entries after TTL and evicts least-recently-used key when full', () => {
  const cache = new TtlLruCache<string, number>({ maxEntries: 10, ttlMs: 5_000 });
  const now = 1_000_000;

  for (let i = 0; i < 10; i++) {
    cache.set(`k${i}`, i, now);
  }
  // Touch k0 so k1 becomes least recently used
  assert.equal(cache.get('k0', now + 100), 0);

  cache.set('k10', 10, now + 200);
  assert.equal(cache.size, 10);
  assert.equal(cache.get('k1', now + 300), undefined);
  assert.equal(cache.get('k0', now + 300), 0);

  // TTL expiry
  assert.equal(cache.get('k0', now + 6_000), undefined);
});

test('Pagination merge helpers deduplicate posts descending and merge users by UID', () => {
  const mkPost = (id: string, createdAtMs: number, content: string): SocialPost => ({
    id,
    authorId: 'u1',
    authorName: 'أحمد',
    authorUsername: 'ahmed',
    authorAvatar: '',
    content,
    topic: 'عام',
    imageUrl: '',
    visibility: 'public',
    likesCount: 0,
    commentsCount: 0,
    createdAtMs,
    updatedAtMs: createdAtMs,
  });

  const mergedPosts = mergeUniqueByIdDescending(
    [mkPost('p2', 200, 'new-p2'), mkPost('p3', 300, 'p3')],
    [mkPost('p1', 100, 'p1'), mkPost('p2', 200, 'old-p2')]
  );
  assert.deepEqual(
    mergedPosts.map((p) => `${p.id}:${p.content}`),
    ['p3:p3', 'p2:new-p2', 'p1:p1']
  );

  const mkUser = (uid: string, name: string): UserProfile => ({
    uid,
    displayName: name,
    username: uid,
    bio: '',
    avatarUrl: '',
    visibility: 'public',
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    createdAtMs: 100,
    updatedAtMs: 100,
  });

  const mergedUsers = mergeUsersByUid([mkUser('u1', 'Old'), mkUser('u2', 'Two')], [mkUser('u1', 'New'), mkUser('u3', 'Three')]);
  assert.equal(mergedUsers.length, 3);
  assert.equal(mergedUsers.find((u) => u.uid === 'u1')?.displayName, 'New');
});

test('Scaling pagination labels exist in Arabic, French, and English', () => {
  for (const lang of ['ar', 'fr', 'en'] as const) {
    assert.ok(TRANSLATIONS[lang].feed.loadMorePosts.length > 0);
    assert.ok(TRANSLATIONS[lang].feed.loadingMorePosts.length > 0);
    assert.ok(TRANSLATIONS[lang].explore.loadMoreUsers.length > 0);
    assert.ok(TRANSLATIONS[lang].explore.loadingMoreUsers.length > 0);
    assert.ok(TRANSLATIONS[lang].explore.refreshUsers.length > 0);
  }
});

test('Exclusive Founder RBAC strictly locks Cloud identity and Local earliest account', () => {
  assert.equal(FOUNDER_EMAIL, 'charaf250021@gmail.com');
  assert.equal(isFounderCloudIdentity('charaf250021@gmail.com', true), true);
  assert.equal(isFounderCloudIdentity('CHARAF250021@GMAIL.COM', true), true);
  assert.equal(isFounderCloudIdentity('charaf250021@gmail.com', false), false);
  assert.equal(isFounderCloudIdentity('other@gmail.com', true), false);
  assert.equal(isFounderCloudIdentity(null, true), false);

  const mkAccount = (
    uid: string,
    createdAtMs: number,
    role?: 'founder' | 'member',
    isVerified?: boolean
  ): UserProfile => ({
    uid,
    displayName: uid,
    username: uid,
    bio: '',
    avatarUrl: '',
    visibility: 'public',
    role,
    isVerified,
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    createdAtMs,
    updatedAtMs: createdAtMs,
  });

  const uFounder = mkAccount('u_founder', 1000);
  const uAlice = mkAccount('u_alice', 2000);
  const uBob = mkAccount('u_bob', 3000);
  const all = [uBob, uAlice, uFounder];

  assert.equal(resolveEarliestUserUid(all), 'u_founder');
  assert.equal(resolveIsFounderAccount(uFounder, all), true);
  assert.equal(resolveIsFounderAccount(uAlice, all), false);
  assert.equal(resolveIsFounderAccount(uBob, all), false);

  // Even if an account claims role='founder' locally, Cloud mode checks verified Google email
  assert.equal(
    resolveIsFounderAccount(mkAccount('u_spoof', 500, 'founder'), all, {
      isCloudAuth: true,
      email: 'attacker@gmail.com',
      emailVerified: true,
    }),
    false
  );
  assert.equal(
    resolveIsFounderAccount(uFounder, all, {
      isCloudAuth: true,
      email: FOUNDER_EMAIL,
      emailVerified: true,
    }),
    true
  );

  // Founder can edit anyone and delete any non-self user, while members can only edit themselves
  assert.equal(canFounderEditAccount(uFounder, uAlice, true), true);
  assert.equal(canFounderEditAccount(uAlice, uBob, false), false);
  assert.equal(canFounderEditAccount(uAlice, uAlice, false), true);
  assert.equal(canFounderDeleteAccount(uFounder, uAlice, true), true);
  assert.equal(canFounderDeleteAccount(uFounder, uFounder, true), false);
  assert.equal(canFounderDeleteAccount(uAlice, uBob, false), false);
});

test('Local Founder normalization and account removal cascade state cleanly', () => {
  const mkUser = (uid: string, createdAtMs: number): UserProfile => ({
    uid,
    displayName: uid,
    username: uid,
    bio: '',
    avatarUrl: '',
    visibility: 'public',
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    createdAtMs,
    updatedAtMs: createdAtMs,
  });

  const uFirst = mkUser('local_first', 1000);
  const uSecond = mkUser('local_second', 2000);
  const normalized = normalizeLocalUsersFounder([uSecond, uFirst], uSecond);
  assert.equal(normalized.users.find((u) => u.uid === 'local_first')?.role, 'founder');
  assert.equal(normalized.users.find((u) => u.uid === 'local_second')?.role, 'member');
  assert.equal(normalized.currentUser?.role, 'member');

  const base = createInitialLocalState();
  const founder = { ...uFirst, role: 'founder' as const, isVerified: true, postsCount: 1, followingCount: 1 };
  const target = { ...uSecond, role: 'member' as const, postsCount: 1, followersCount: 1 };
  const populated = {
    ...base,
    currentUser: founder,
    users: [founder, target],
    posts: [
      {
        id: 'p_f',
        authorId: founder.uid,
        authorName: founder.displayName,
        authorUsername: founder.username,
        authorAvatar: '',
        content: 'Founder post',
        topic: 'عام' as const,
        imageUrl: '',
        visibility: 'public' as const,
        likesCount: 0,
        commentsCount: 0,
        createdAtMs: 100,
        updatedAtMs: 100,
      },
      {
        id: 'p_t',
        authorId: target.uid,
        authorName: target.displayName,
        authorUsername: target.username,
        authorAvatar: '',
        content: 'Target post',
        topic: 'عام' as const,
        imageUrl: '',
        visibility: 'public' as const,
        likesCount: 0,
        commentsCount: 0,
        createdAtMs: 200,
        updatedAtMs: 200,
      },
    ],
    stories: [
      {
        id: 'st_t',
        authorId: target.uid,
        authorName: target.displayName,
        authorUsername: target.username,
        authorAvatar: '',
        mediaType: 'image' as const,
        mediaUrl: '/api/media/550e8400-e29b-41d4-a716-446655440009.jpg',
        visibility: 'public' as const,
        createdAtMs: 200,
        expiresAtMs: Date.now() + 50_000,
      },
    ],
    commentsByPost: {
      p_f: [
        {
          id: 'c_t',
          postId: 'p_f',
          authorId: target.uid,
          authorName: target.displayName,
          authorUsername: target.username,
          authorAvatar: '',
          content: 'comment by deleted target',
          createdAtMs: 300,
        },
      ],
      p_t: [],
    },
    likedPostIds: ['p_t', 'p_f'],
    bookmarkedPostIds: ['p_t'],
    followEdges: [{ followerId: founder.uid, followingId: target.uid }],
    followingIds: [target.uid],
    followRequests: [
      {
        id: 'req_1',
        requesterId: target.uid,
        targetId: founder.uid,
        requesterName: target.displayName,
        requesterUsername: target.username,
        requesterAvatar: '',
        createdAtMs: 300,
      },
    ],
    conversations: [
      {
        id: 'conv_ft',
        participantIds: [founder.uid, target.uid].sort() as [string, string],
        lastMessage: 'hi',
        lastSenderId: founder.uid,
        createdAtMs: 300,
        updatedAtMs: 300,
      },
    ],
    messagesByConv: {
      conv_ft: [
        {
          id: 'msg_1',
          conversationId: 'conv_ft',
          senderId: founder.uid,
          senderName: founder.displayName,
          text: 'hi',
          createdAtMs: 300,
        },
      ],
    },
  };

  const cleaned = removeUserFromLocalState(populated, target.uid);
  assert.equal(cleaned.users.length, 1);
  assert.equal(cleaned.users[0].uid, founder.uid);
  assert.equal(cleaned.users[0].followingCount, 0);
  assert.equal(cleaned.users[0].postsCount, 1);
  assert.equal(cleaned.posts.length, 1);
  assert.equal(cleaned.stories.length, 0);
  assert.equal(cleaned.commentsByPost.p_t, undefined);
  assert.equal(cleaned.commentsByPost.p_f.length, 0);
  assert.deepEqual(cleaned.likedPostIds, ['p_f']);
  assert.deepEqual(cleaned.bookmarkedPostIds, []);
  assert.equal(cleaned.followEdges.length, 0);
  assert.equal(cleaned.followRequests.length, 0);
  assert.equal(cleaned.conversations.length, 0);
  assert.equal(cleaned.messagesByConv.conv_ft, undefined);
});

test('Founder verification and account deletion translations exist across ar, fr, and en', () => {
  assert.equal(
    validateProfileInput({
      displayName: 'مؤسس المنصة',
      username: 'founder_user',
      bio: '',
      avatarUrl: '',
      role: 'founder',
      isVerified: true,
    }).valid,
    true
  );

  for (const lang of ['ar', 'fr', 'en'] as const) {
    assert.ok(TRANSLATIONS[lang].deleteConfirm.titleAccount.length > 0);
    assert.ok(TRANSLATIONS[lang].deleteConfirm.warningAccount.length > 0);
    assert.ok(TRANSLATIONS[lang].profile.founderBadge.length > 0);
    assert.ok(TRANSLATIONS[lang].profile.verifiedAccountBadge.length > 0);
    assert.ok(TRANSLATIONS[lang].profile.founderVerifyBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].profile.founderUnverifyBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].profile.founderEditAccountBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].profile.founderDeleteAccountBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].toasts.accountDeleted('Test').length > 0);
  }
});

test('DM attachment classifier allows photos, videos, and safe documents while blocking executables and scripts', () => {
  assert.equal(classifyChatAttachmentFile({ name: 'photo.jpg', type: 'image/jpeg' }).kind, 'image');
  assert.equal(classifyChatAttachmentFile({ name: 'clip.mp4', type: 'video/mp4' }).kind, 'video');
  assert.equal(classifyChatAttachmentFile({ name: 'report.pdf', type: 'application/pdf' }).kind, 'file');
  assert.equal(classifyChatAttachmentFile({ name: 'archive.zip', type: 'application/zip' }).kind, 'file');
  assert.equal(classifyChatAttachmentFile({ name: 'notes.txt', type: 'text/plain' }).kind, 'file');

  // Blocked XSS / executable extensions and MIME types
  assert.equal(classifyChatAttachmentFile({ name: 'evil.html', type: 'text/html' }).kind, 'blocked');
  assert.equal(classifyChatAttachmentFile({ name: 'vector.svg', type: 'image/svg+xml' }).kind, 'blocked');
  assert.equal(classifyChatAttachmentFile({ name: 'payload.js', type: 'application/javascript' }).kind, 'blocked');
  assert.equal(classifyChatAttachmentFile({ name: 'installer.exe', type: 'application/octet-stream' }).kind, 'blocked');
  assert.equal(classifyChatAttachmentFile({ name: 'run.sh', type: 'text/plain' }).kind, 'blocked');

  assert.equal(
    validateChatAttachmentFile({ name: 'brief.pdf', type: 'application/pdf', size: MAX_CHAT_FILE_BYTES }, 'ar').valid,
    true
  );
  assert.equal(
    validateChatAttachmentFile({ name: 'too-big.zip', type: 'application/zip', size: MAX_CHAT_FILE_BYTES + 1 }, 'ar').valid,
    false
  );
  assert.equal(
    validateChatAttachmentFile({ name: 'xss.html', type: 'text/html', size: 120 }, 'en').valid,
    false
  );

  assert.equal(sanitizeDownloadFilename('../../secret/my:doc?.pdf'), 'my_doc_.pdf');
  assert.equal(
    buildAttachmentDownloadUrl('/api/files/550e8400-e29b-41d4-a716-446655440000.pdf', 'report 2026.pdf'),
    '/api/files/550e8400-e29b-41d4-a716-446655440000.pdf?name=report%202026.pdf'
  );
  assert.equal(formatChatFileSize(512, 'en'), '512 B');
  assert.equal(formatChatFileSize(4096, 'en'), '4 KB');
});

test('Direct message validation permits optional caption with photo/video/file and blocks unsafe URLs', () => {
  const validImg = '/api/media/550e8400-e29b-41d4-a716-446655440010.webp';
  const validVid = '/api/media/550e8400-e29b-41d4-a716-446655440011.mp4';
  const validDoc = '/api/files/550e8400-e29b-41d4-a716-446655440012.pdf';

  assert.equal(isSafeDmAttachmentUrl(validImg), true);
  assert.equal(isSafeDmAttachmentUrl(validDoc), true);
  assert.equal(isSafeDmAttachmentUrl('/api/files/550e8400-e29b-41d4-a716-446655440012.html'), false);
  assert.equal(isSafeDmAttachmentUrl('/api/files/550e8400-e29b-41d4-a716-446655440012.svg'), false);
  assert.equal(isSafeDmAttachmentUrl('data:text/html;base64,PGgxPkZhaWw8L2gxPg=='), false);

  assert.equal(
    validateMessageInput({ text: '', attachmentType: 'image', attachmentUrl: validImg }, 'ar').valid,
    true
  );
  assert.equal(
    validateMessageInput({ text: '', attachmentType: 'video', attachmentUrl: validVid }, 'fr').valid,
    true
  );
  assert.equal(
    validateMessageInput({
      text: 'ملف المشروع',
      attachmentType: 'file',
      attachmentUrl: validDoc,
      attachmentName: 'specs.pdf',
      attachmentSize: 20480,
    }, 'ar').valid,
    true
  );
  assert.equal(validateMessageInput({ text: '   ' }, 'en').valid, false);
  assert.equal(
    validateMessageInput({ text: '', attachmentType: 'file', attachmentUrl: 'javascript:alert(1)' }, 'en').valid,
    false
  );
});

test('Chat wallpaper presets, custom photo wallpapers, and Instagram DM preview labels work across languages', () => {
  assert.ok(CHAT_WALLPAPER_PRESETS.length >= 8);
  assert.equal(isValidChatWallpaper('ig-twilight'), true);
  assert.equal(isValidChatWallpaper('/api/media/550e8400-e29b-41d4-a716-446655440099.jpg'), true);
  assert.equal(isValidChatWallpaper('javascript:alert(1)'), false);
  assert.equal(isValidChatWallpaper('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);

  const twilight = resolveConversationWallpaper('ig-twilight');
  assert.equal(twilight.kind, 'preset');
  assert.equal(twilight.isDarkSurface, true);
  assert.ok(twilight.outgoingBubbleBg?.includes('linear-gradient'));

  const customPhoto = resolveConversationWallpaper('/api/media/550e8400-e29b-41d4-a716-446655440099.jpg');
  assert.equal(customPhoto.kind, 'image');
  assert.equal(customPhoto.isDarkSurface, true);

  for (const lang of ['ar', 'fr', 'en'] as const) {
    assert.ok(buildConversationLastMessagePreview('', 'image', undefined, lang).length > 0);
    assert.ok(buildConversationLastMessagePreview('', 'video', undefined, lang).length > 0);
    assert.ok(buildConversationLastMessagePreview('', 'file', 'deck.pdf', lang).includes('deck.pdf'));
    assert.ok(TRANSLATIONS[lang].messages.wallpaperBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].messages.attachFileBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].messages.attachMediaBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].messages.downloadFileBtn.length > 0);
  }
});

test('Activity notifications allow likes/comments/replies/follows/verified and strictly exclude DM/message alerts', () => {
  for (const allowedType of ALLOWED_NOTIFICATION_TYPES) {
    assert.equal(isAllowedActivityNotificationType(allowedType), true);
  }

  // Strictly block direct message / chat notifications
  assert.equal(isAllowedActivityNotificationType('dm'), false);
  assert.equal(isAllowedActivityNotificationType('message'), false);
  assert.equal(isAllowedActivityNotificationType('direct_message'), false);
  assert.equal(isAllowedActivityNotificationType('chat'), false);
  assert.equal(isAllowedActivityNotificationType(''), false);

  const actor: UserProfile = {
    uid: 'u_actor',
    displayName: 'سلمى',
    username: 'salma_m',
    bio: '',
    avatarUrl: '',
    avatarShape: 'rounded',
    visibility: 'public',
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    createdAtMs: 1000,
    updatedAtMs: 1000,
  };

  // Self-notifications and DM notifications must be rejected
  assert.equal(buildLocalNotification({ recipientId: 'u_actor', actor, type: 'like', postId: 'p1' }), null);
  assert.equal(buildLocalNotification({ recipientId: 'u_target', actor, type: 'dm', previewText: 'مرحبا' }), null);
  assert.equal(buildLocalNotification({ recipientId: 'u_target', actor, type: 'message', previewText: 'hi' }), null);

  // Valid activity notification sanitizes and truncates preview text
  const longPreview = `  ${'أ'.repeat(200)}  `;
  const likeNotif = buildLocalNotification({
    recipientId: 'u_target',
    actor,
    type: 'like',
    postId: 'p1',
    previewText: longPreview,
    nowMs: 5000,
  });
  assert.ok(likeNotif);
  assert.equal(likeNotif.read, false);
  assert.equal(likeNotif.previewText?.length, NOTIFICATION_PREVIEW_MAX);
  assert.equal(sanitizeNotificationPreview('  سطر   واحد \n جديد  '), 'سطر واحد جديد');

  // Filtering strips invalid DM entries and self entries, sorts newest first, and counts unread accurately
  const forgedDmNotif = {
    id: 'bad_dm',
    recipientId: 'u_target',
    actorId: 'u_actor',
    actorName: 'سلمى',
    actorUsername: 'salma_m',
    actorAvatar: '',
    type: 'dm',
    read: false,
    createdAtMs: 9000,
  } as unknown as AppNotification;

  const followNotif = buildLocalNotification({
    recipientId: 'u_target',
    actor,
    type: 'follow',
    nowMs: 7000,
  })!;

  const filtered = filterAndSortNotifications([likeNotif, forgedDmNotif, followNotif]);
  assert.deepEqual(
    filtered.map((n) => n.id),
    [followNotif.id, likeNotif.id]
  );
  assert.equal(countUnreadNotifications([likeNotif, forgedDmNotif, { ...followNotif, read: true }]), 1);
});

test('Local notification cleanup removes deleted users and notification i18n strings exist across ar, fr, en', () => {
  const base = createInitialLocalState();
  const uKeep: UserProfile = {
    uid: 'u_keep',
    displayName: 'أمير',
    username: 'amir',
    bio: '',
    avatarUrl: '',
    visibility: 'public',
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    createdAtMs: 1000,
    updatedAtMs: 1000,
  };
  const uDrop: UserProfile = {
    ...uKeep,
    uid: 'u_drop',
    displayName: 'مغادر',
    username: 'drop',
  };

  const notifFromDrop = buildLocalNotification({
    recipientId: uKeep.uid,
    actor: uDrop,
    type: 'comment',
    postId: 'p1',
    nowMs: 3000,
  })!;
  const notifToDrop = buildLocalNotification({
    recipientId: uDrop.uid,
    actor: uKeep,
    type: 'verified',
    nowMs: 4000,
  })!;
  const otherNotif = buildLocalNotification({
    recipientId: uKeep.uid,
    actor: { ...uKeep, uid: 'u_third', username: 'third' },
    type: 'like',
    postId: 'p2',
    nowMs: 5000,
  })!;

  const cleaned = removeUserFromLocalState(
    {
      ...base,
      currentUser: uKeep,
      users: [uKeep, uDrop],
      notifications: [notifFromDrop, notifToDrop, otherNotif],
    },
    uDrop.uid
  );
  assert.deepEqual(
    cleaned.notifications.map((n) => n.id),
    [otherNotif.id]
  );

  for (const lang of ['ar', 'fr', 'en'] as const) {
    const n = TRANSLATIONS[lang].notifications;
    assert.ok(n.bellAria.length > 0);
    assert.ok(n.bellUnreadAria(3).includes('3'));
    assert.ok(n.title.length > 0);
    assert.ok(n.noMessagesNotice.length > 0);
    assert.ok(n.markAllRead.length > 0);
    assert.ok(n.clearAll.length > 0);
    assert.ok(n.actionLike.length > 0);
    assert.ok(n.actionComment.length > 0);
    assert.ok(n.actionReply.length > 0);
    assert.ok(n.actionFollow.length > 0);
    assert.ok(n.actionFollowRequest.length > 0);
    assert.ok(n.actionFollowAccept.length > 0);
    assert.ok(n.actionVerified.length > 0);
  }
});

test('Blocking helpers isolate blocked users across content, messaging, stories, and IDs', () => {
  assert.equal(buildBlockId('user_a', 'user_b'), 'user_a_user_b');

  const blockedByMe = new Set(['user_b']);
  const blockedMe = new Set(['user_c']);
  const blockedEitherWay = new Set(['user_b', 'user_c']);

  assert.equal(isBlockedEitherWay('user_a', 'user_b', blockedByMe, blockedMe), true);
  assert.equal(isBlockedEitherWay('user_a', 'user_c', blockedByMe, blockedMe), true);
  assert.equal(isBlockedEitherWay('user_a', 'user_a', blockedByMe, blockedMe), false);
  assert.equal(isBlockedEitherWay('user_a', 'user_d', blockedByMe, blockedMe), false);

  assert.equal(
    canViewUserContent('user_a', 'public', 'user_b', new Set(['user_b']), new Set(), blockedEitherWay),
    false
  );
  assert.equal(
    canViewUserContent('user_a', 'public', 'user_d', new Set(), new Set(), blockedEitherWay),
    true
  );

  assert.equal(
    canMessageUser(
      'user_a',
      { uid: 'user_b', visibility: 'public' },
      new Set(['user_b']),
      new Set(['user_b']),
      blockedEitherWay
    ),
    false
  );
  assert.equal(
    canMessageUser(
      'user_a',
      { uid: 'user_c', visibility: 'public' },
      new Set(),
      new Set(),
      blockedEitherWay
    ),
    false
  );
  assert.equal(
    canMessageUser(
      'user_a',
      { uid: 'user_d', visibility: 'public' },
      new Set(),
      new Set(),
      blockedEitherWay
    ),
    true
  );

  const nowMs = 1_700_000_000_000;
  const stories: StoryItem[] = [
    {
      id: 's_blocked',
      authorId: 'user_b',
      authorName: 'B',
      authorUsername: 'user_b',
      authorAvatar: 'https://example.com/b.jpg',
      mediaType: 'image',
      mediaUrl: 'https://example.com/sb.jpg',
      visibility: 'public',
      createdAtMs: nowMs - 1000,
      expiresAtMs: nowMs + 60_000,
    },
    {
      id: 's_active',
      authorId: 'user_d',
      authorName: 'D',
      authorUsername: 'user_d',
      authorAvatar: 'https://example.com/d.jpg',
      mediaType: 'image',
      mediaUrl: 'https://example.com/sd.jpg',
      visibility: 'public',
      createdAtMs: nowMs - 500,
      expiresAtMs: nowMs + 60_000,
    },
    {
      id: 's_expired',
      authorId: 'user_e',
      authorName: 'E',
      authorUsername: 'user_e',
      authorAvatar: 'https://example.com/e.jpg',
      mediaType: 'image',
      mediaUrl: 'https://example.com/se.jpg',
      visibility: 'public',
      createdAtMs: nowMs - 90_000,
      expiresAtMs: nowMs - 10,
    },
  ];

  const groups = groupActiveStoriesByAuthor(
    stories,
    'user_a',
    new Set(),
    new Set(),
    new Map(),
    nowMs,
    blockedEitherWay
  );
  const activeIds = getActiveStoryAuthorIds(groups);
  assert.equal(activeIds.has('user_d'), true);
  assert.equal(activeIds.has('user_b'), false);
  assert.equal(activeIds.has('user_e'), false);
  assert.equal(getActiveStoryAuthorIds([]).size, 0);
});

test('DM unread count helpers sanitize counts and exclude blocked conversations', () => {
  const convA: DirectConversation = {
    id: 'user_a_user_b',
    participantIds: ['user_a', 'user_b'],
    lastMessage: 'hi',
    lastSenderId: 'user_b',
    unreadCounts: { user_a: 2, user_b: 0 },
    createdAtMs: 900,
    updatedAtMs: 1000,
  };
  const convC: DirectConversation = {
    id: 'user_a_user_c',
    participantIds: ['user_a', 'user_c'],
    lastMessage: 'hey',
    lastSenderId: 'user_c',
    unreadCounts: { user_a: 3.7, user_c: -5 },
    createdAtMs: 1900,
    updatedAtMs: 2000,
  };
  const convInvalid: DirectConversation = {
    id: 'user_a_user_d',
    participantIds: ['user_a', 'user_d'],
    lastMessage: '',
    lastSenderId: '',
    unreadCounts: { user_a: Number.NaN },
    createdAtMs: 2900,
    updatedAtMs: 3000,
  };

  assert.equal(getConversationUnreadCount(convA, 'user_a'), 2);
  assert.equal(getConversationUnreadCount(convA, 'user_b'), 0);
  assert.equal(getConversationUnreadCount(convC, 'user_a'), 3);
  assert.equal(getConversationUnreadCount(convC, 'user_c'), 0);
  assert.equal(getConversationUnreadCount(convInvalid, 'user_a'), 0);
  assert.equal(getTotalUnreadMessagesCount([convA, convC, convInvalid], 'user_a'), 5);
  assert.equal(
    getTotalUnreadMessagesCount([convA, convC, convInvalid], 'user_a', new Set(['user_c'])),
    2
  );
});

test('Local store block helpers track outgoing/incoming blocks and clean up on user deletion', () => {
  const base = createInitialLocalState();
  const state = {
    ...base,
    blockEdges: [
      { blockerId: 'u_1', blockedId: 'u_2', createdAtMs: 100 },
      { blockerId: 'u_3', blockedId: 'u_1', createdAtMs: 200 },
    ],
  };

  assert.deepEqual(Array.from(getLocalBlockedByMeSet(state, 'u_1')), ['u_2']);
  assert.deepEqual(Array.from(getLocalBlockedMeSet(state, 'u_1')), ['u_3']);

  const afterRemove = removeUserFromLocalState(state, 'u_2');
  assert.equal(afterRemove.blockEdges.length, 1);
  assert.equal(afterRemove.blockEdges[0].blockerId, 'u_3');
});

test('All new unfollow, block, story, and unread DM translation keys exist in ar, fr, and en', () => {
  for (const lang of ['ar', 'fr', 'en'] as const) {
    const t = TRANSLATIONS[lang];
    assert.ok(t.explore.unfollow.length > 0);
    assert.ok(t.explore.unfollowAria('Sam').includes('Sam'));
    assert.ok(t.explore.blockUser.length > 0);
    assert.ok(t.explore.unblockUser.length > 0);
    assert.ok(t.messages.blockUserBtn.length > 0);
    assert.ok(t.messages.unblockUserBtn.length > 0);
    assert.ok(t.messages.blockedByMeBanner('Sam').includes('Sam'));
    assert.ok(t.messages.blockedByThemBanner('Sam').includes('Sam'));
    assert.ok(t.messages.unreadBadgeAria(2, 'Sam').includes('2'));
    assert.ok(t.profile.unfollow.length > 0);
    assert.ok(t.profile.removeFollowerBtn.length > 0);
    assert.ok(t.profile.removeFollowerAria('Sam').includes('Sam'));
    assert.ok(t.profile.blockUserBtn.length > 0);
    assert.ok(t.profile.unblockUserBtn.length > 0);
    assert.ok(t.profile.blockedListBtn(4).includes('4'));
    assert.ok(t.profile.connectionsTitle.length > 0);
    assert.ok(t.profile.followersTab(1).includes('1'));
    assert.ok(t.profile.followingTab(2).includes('2'));
    assert.ok(t.profile.blockedTab(3).includes('3'));
    assert.ok(t.toasts.unfollowedUser('Sam').includes('Sam'));
    assert.ok(t.toasts.followerRemoved('Sam').includes('Sam'));
    assert.ok(t.toasts.userBlocked('Sam').includes('Sam'));
    assert.ok(t.toasts.userUnblocked('Sam').includes('Sam'));
    assert.ok(t.toasts.actionFailed.length > 0);
  }
});

test('Site branding uses mimo across Arabic, French, and English translations', () => {
  for (const lang of ['ar', 'fr', 'en'] as const) {
    const t = TRANSLATIONS[lang];
    assert.equal(t.appTitle, 'mimo');
    assert.ok(t.appMetaTitle.includes('mimo'));
    assert.ok(t.sidebar.joinTitle.includes('mimo'));
    assert.ok(t.auth.welcomeTitle.includes('mimo'));
    assert.ok(t.profile.guestTitle.includes('mimo'));
  }
});

test('PWA helpers detect standalone mode, iOS user agents, and install prompt states', () => {
  assert.equal(isIOSUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'), true);
  assert.equal(isIOSUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), false);
  assert.equal(isStandaloneDisplayMode(true, false), true);
  assert.equal(isStandaloneDisplayMode(false, true), true);
  assert.equal(isStandaloneDisplayMode(false, false), false);

  assert.equal(resolveInstallState({ hasDeferredPrompt: true, isInstalled: true, isIOS: false }), 'hidden');
  assert.equal(resolveInstallState({ hasDeferredPrompt: true, isInstalled: false, isIOS: false }), 'prompt');
  assert.equal(resolveInstallState({ hasDeferredPrompt: false, isInstalled: false, isIOS: true }), 'ios-guide');
  assert.equal(resolveInstallState({ hasDeferredPrompt: false, isInstalled: false, isIOS: false }), 'hidden');

  for (const lang of ['ar', 'fr', 'en'] as const) {
    const pwa = TRANSLATIONS[lang].pwa;
    assert.ok(pwa.installBtn.length > 0);
    assert.ok(pwa.installShort.length > 0);
    assert.ok(pwa.iosGuideStep1.length > 0);
    assert.ok(pwa.iosGuideStep2.length > 0);
    assert.ok(pwa.offlineBanner.length > 0);
  }
});

test('PWA public icon assets exist with valid PNG dimensions and SVG brand mark', () => {
  const publicDir = path.resolve(process.cwd(), 'public');
  assert.equal(fs.existsSync(path.join(publicDir, 'icon.svg')), true);

  const expectedPngs: Array<[string, number, number]> = [
    ['pwa-192x192.png', 192, 192],
    ['pwa-512x512.png', 512, 512],
    ['pwa-maskable-512x512.png', 512, 512],
    ['apple-touch-icon.png', 180, 180],
  ];

  for (const [file, expectedW, expectedH] of expectedPngs) {
    const buf = fs.readFileSync(path.join(publicDir, file));
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(buf.readUInt32BE(16), expectedW);
    assert.equal(buf.readUInt32BE(20), expectedH);
  }
});

test('Voice message attachment validation accepts audio formats and duration bounds', () => {
  const sampleAudioUrl = '/api/media/550e8400-e29b-41d4-a716-446655440000.weba';
  assert.equal(isSafeDmAttachmentUrl(sampleAudioUrl), true);
  assert.equal(
    isSafeDmAttachmentUrl('/api/media/550e8400-e29b-41d4-a716-446655440000.oga'),
    true
  );
  assert.equal(
    isSafeDmAttachmentUrl('/api/media/550e8400-e29b-41d4-a716-446655440000.m4a'),
    true
  );
  assert.equal(
    isSafeDmAttachmentUrl('/api/media/550e8400-e29b-41d4-a716-446655440000.mp3'),
    true
  );
  assert.equal(
    isSafeDmAttachmentUrl('/api/media/550e8400-e29b-41d4-a716-446655440000.wav'),
    true
  );

  assert.equal(
    validateMessageInput({
      text: '',
      attachmentType: 'audio',
      attachmentUrl: sampleAudioUrl,
      attachmentName: 'voice-message.weba',
      attachmentMime: 'audio/webm',
      attachmentSize: 24576,
      attachmentDurationSec: 18,
    }).valid,
    true
  );

  assert.equal(
    validateMessageInput({
      text: '',
      attachmentType: 'audio',
      attachmentUrl: sampleAudioUrl,
      attachmentDurationSec: 999,
    }).valid,
    false
  );

  assert.equal(classifyChatAttachmentFile({ type: 'audio/webm;codecs=opus', name: 'note.weba' }).kind, 'audio');
  assert.equal(classifyChatAttachmentFile({ type: '', name: 'clip.mp3' }).kind, 'audio');
  assert.ok(buildConversationLastMessagePreview('', 'audio', undefined, 'ar').includes('🎤'));
  assert.ok(buildConversationLastMessagePreview('', 'audio', undefined, 'en').includes('Voice message'));
});

test('Direct message & conversation deletion helpers recalculate previews cleanly', () => {
  const convId = buildConversationId('u1', 'u2');
  const conv: DirectConversation = {
    id: convId,
    participantIds: ['u1', 'u2'],
    lastMessage: '🎤 رسالة صوتية',
    lastSenderId: 'u2',
    unreadCounts: { u1: 0, u2: 0 },
    createdAtMs: 1000,
    updatedAtMs: 3000,
  };
  const msg1: DirectMessage = {
    id: 'm1',
    conversationId: convId,
    senderId: 'u1',
    senderName: 'User One',
    text: 'First hello',
    createdAtMs: 1500,
  };
  const msg2: DirectMessage = {
    id: 'm2',
    conversationId: convId,
    senderId: 'u2',
    senderName: 'User Two',
    text: '',
    attachmentType: 'audio',
    attachmentUrl: '/api/media/550e8400-e29b-41d4-a716-446655440000.weba',
    createdAtMs: 3000,
  };

  const metaRemaining = buildDeletedLastMessageMeta([msg1], 'u1', 'en');
  assert.equal(metaRemaining.lastMessage, 'First hello');
  assert.equal(metaRemaining.lastSenderId, 'u1');

  const metaEmpty = buildDeletedLastMessageMeta([], 'u1', 'en');
  assert.equal(metaEmpty.lastMessage, '');
  assert.equal(metaEmpty.lastSenderId, 'u1');

  const afterDelMsg = removeMessageFromLocalState({
    conversations: [conv],
    messagesByConv: { [convId]: [msg1, msg2] },
    conversationId: convId,
    messageId: 'm2',
    actorUid: 'u1',
    lang: 'en',
  });
  assert.equal(afterDelMsg.messagesByConv[convId].length, 1);
  assert.equal(afterDelMsg.conversations[0].lastMessage, 'First hello');
  assert.equal(afterDelMsg.conversations[0].lastSenderId, 'u1');

  const afterDelConv = removeConversationFromLocalState({
    conversations: afterDelMsg.conversations,
    messagesByConv: afterDelMsg.messagesByConv,
    conversationId: convId,
  });
  assert.equal(afterDelConv.conversations.length, 0);
  assert.equal(afterDelConv.messagesByConv[convId], undefined);
});

test('WebRTC call signaling helpers enforce valid IDs, state locking, permissions, and formatting', () => {
  const callId = buildCallId('caller_1', 'callee_2', 1700000000000, 'abc12');
  assert.equal(isValidId(callId), true);

  assert.equal(isTerminalCallStatus('ended'), true);
  assert.equal(isTerminalCallStatus('declined'), true);
  assert.equal(isTerminalCallStatus('missed'), true);
  assert.equal(isTerminalCallStatus('ringing'), false);
  assert.equal(isActiveCallStatus('ringing'), true);
  assert.equal(isActiveCallStatus('active'), true);
  assert.equal(isActiveCallStatus('ended'), false);

  assert.equal(canTransitionCallStatus('ringing', 'active'), true);
  assert.equal(canTransitionCallStatus('ringing', 'declined'), true);
  assert.equal(canTransitionCallStatus('active', 'ended'), true);
  assert.equal(canTransitionCallStatus('ended', 'active'), false);
  assert.equal(canTransitionCallStatus('declined', 'ringing'), false);

  assert.equal(formatCallDuration(0), '00:00');
  assert.equal(formatCallDuration(65), '01:05');
  assert.equal(formatCallDuration(3665), '01:01:05');

  assert.equal(
    isValidCallSdpPayload({ type: 'offer', sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n' }),
    true
  );
  assert.equal(isValidCallSdpPayload({ type: 'offer', sdp: 'bad' }), false);

  assert.equal(
    validateCallIceCandidateInput({
      callId,
      senderId: 'caller_1',
      candidate: 'candidate:1 1 UDP 2122252543 192.168.1.2 50000 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
    }),
    true
  );
  assert.equal(
    validateCallIceCandidateInput({
      callId: 'bad$id',
      senderId: 'caller_1',
      candidate: 'candidate:1',
    }),
    false
  );

  assert.equal(
    canStartCallWithUser('u1', { uid: 'u2', visibility: 'public' }, new Set(), new Set(), new Set()),
    true
  );
  assert.equal(
    canStartCallWithUser('u1', { uid: 'u2', visibility: 'public' }, new Set(), new Set(), new Set(['u2'])),
    false
  );
  assert.equal(
    canStartCallWithUser('u1', { uid: 'u2', visibility: 'private' }, new Set(), new Set(), new Set()),
    false
  );
});

test('Voice message, deletion, and call translations exist in ar, fr, and en', () => {
  for (const lang of ['ar', 'fr', 'en'] as const) {
    const t = TRANSLATIONS[lang];
    assert.ok(t.messages.previewVoice.length > 0);
    assert.ok(t.messages.deleteMessageBtn.length > 0);
    assert.ok(t.messages.deleteConversationBtn.length > 0);
    assert.ok(t.messages.voiceRecordBtn.length > 0);
    assert.ok(t.messages.voiceCallBtn.length > 0);
    assert.ok(t.messages.videoCallBtn.length > 0);
    assert.ok(t.messages.callIncomingTitle('audio').length > 0);
    assert.ok(t.messages.callIncomingTitle('video').length > 0);
    assert.ok(t.messages.callAcceptBtn.length > 0);
    assert.ok(t.messages.callDeclineBtn.length > 0);
    assert.ok(t.messages.callHangupBtn.length > 0);
    assert.ok(t.toasts.messageDeleted.length > 0);
    assert.ok(t.toasts.conversationDeleted.length > 0);
    assert.ok(t.toasts.callDeclinedNotice('Sam').includes('Sam'));
    assert.ok(t.deleteConfirm.titleMessage.length > 0);
    assert.ok(t.deleteConfirm.titleConversation.length > 0);
    assert.ok(t.deleteConfirm.warningMessage.length > 0);
    assert.ok(t.deleteConfirm.warningConversation.length > 0);
  }
});

test('Persistent compressed photo data URLs are accepted for posts/stories/comments while SVG/oversized/video data URLs are rejected', () => {
  const validPhotoDataUrl =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U';
  const oversizedPhotoDataUrl = `data:image/jpeg;base64,${'A'.repeat(BLUEPRINT_LIMITS.POST_MEDIA_DATA_URL_MAX + 1)}`;
  const svgDataUrl = 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+';

  assert.equal(
    validatePostInput({
      content: '',
      topic: 'عام',
      mediaType: 'image',
      imageUrl: validPhotoDataUrl,
    }).valid,
    true
  );
  assert.equal(
    validatePostInput({
      content: '',
      topic: 'عام',
      mediaType: 'image',
      imageUrl: oversizedPhotoDataUrl,
    }).valid,
    false
  );
  assert.equal(
    validatePostInput({
      content: '',
      topic: 'عام',
      mediaType: 'video',
      videoUrl: validPhotoDataUrl,
    }).valid,
    false
  );

  assert.equal(
    validateStoryInput({
      mediaType: 'image',
      mediaUrl: validPhotoDataUrl,
    }).valid,
    true
  );
  assert.equal(
    validateStoryInput({
      mediaType: 'video',
      mediaUrl: validPhotoDataUrl,
    }).valid,
    false
  );
  assert.equal(
    validateStoryInput({
      mediaType: 'image',
      mediaUrl: svgDataUrl,
    }).valid,
    false
  );

  assert.equal(
    validateCommentInput({
      content: '',
      imageUrl: validPhotoDataUrl,
    }).valid,
    true
  );
  assert.equal(
    validateCommentInput({
      content: '',
      imageUrl: oversizedPhotoDataUrl,
    }).valid,
    false
  );
  assert.equal(
    validateCommentInput({
      content: '',
      imageUrl: svgDataUrl,
    }).valid,
    false
  );

  for (const lang of ['ar', 'fr', 'en'] as const) {
    assert.ok(TRANSLATIONS[lang].post.mediaUnavailable.length > 0);
  }
});

test('PWA system notification deep-link builder & search parser round-trip cleanly', () => {
  const dmUrl = buildDeepLinkUrl({
    tab: 'messages',
    kind: 'dm',
    conversationId: 'u1_u2',
    actorId: 'u2',
  });
  assert.equal(dmUrl, '/?tab=messages&conv=u1_u2&uid=u2');
  assert.deepEqual(parseDeepLinkSearch(dmUrl.slice(1)), {
    tab: 'messages',
    conversationId: 'u1_u2',
    postId: undefined,
    actorId: 'u2',
    callId: undefined,
    openNotificationsMenu: undefined,
  });

  const postUrl = buildDeepLinkUrl({
    tab: 'feed',
    kind: 'activity',
    postId: 'post_99',
    actorId: 'u3',
  });
  assert.deepEqual(parseDeepLinkSearch(postUrl.slice(1)), {
    tab: 'feed',
    conversationId: undefined,
    postId: 'post_99',
    actorId: 'u3',
    callId: undefined,
    openNotificationsMenu: undefined,
  });

  assert.equal(parseDeepLinkSearch(''), null);
  assert.equal(parseDeepLinkSearch('?foo=bar'), null);
});

test('PWA system notification suppression prevents duplicate alerts in active focused thread and triggers when backgrounded', () => {
  const baseParams = {
    enabled: true,
    permission: 'granted' as const,
    currentUserUid: 'u1',
    conversationId: 'u1_u2',
    senderId: 'u2',
    blockedIds: new Set<string>(),
    unreadCount: 2,
    prevUnreadCount: 1,
  };

  // Suppress when user is looking directly at this thread in an active visible focused window
  assert.equal(
    shouldShowDmSystemNotification({
      ...baseParams,
      activeTab: 'messages',
      activeConversationId: 'u1_u2',
      pageVisible: true,
      pageFocused: true,
    }),
    false
  );

  // Trigger when user is on feed / another tab
  assert.equal(
    shouldShowDmSystemNotification({
      ...baseParams,
      activeTab: 'feed',
      activeConversationId: 'u1_u2',
      pageVisible: true,
      pageFocused: true,
    }),
    true
  );

  // Trigger when app/window is hidden or unfocused even if activeConversationId matches
  assert.equal(
    shouldShowDmSystemNotification({
      ...baseParams,
      activeTab: 'messages',
      activeConversationId: 'u1_u2',
      pageVisible: false,
      pageFocused: false,
    }),
    true
  );

  // Suppress if unread did not increase, self-sent, blocked, or disabled
  assert.equal(
    shouldShowDmSystemNotification({
      ...baseParams,
      unreadCount: 1,
      prevUnreadCount: 1,
      activeTab: 'feed',
      activeConversationId: null,
      pageVisible: true,
      pageFocused: true,
    }),
    false
  );
  assert.equal(
    shouldShowDmSystemNotification({
      ...baseParams,
      senderId: 'u1',
      activeTab: 'feed',
      activeConversationId: null,
      pageVisible: false,
      pageFocused: false,
    }),
    false
  );
  assert.equal(
    shouldShowDmSystemNotification({
      ...baseParams,
      blockedIds: new Set(['u2']),
      activeTab: 'feed',
      activeConversationId: null,
      pageVisible: false,
      pageFocused: false,
    }),
    false
  );
});

test('PWA system notification rules and payloads cover activity alerts, incoming calls, icon sanitization, and app badge counts', () => {
  assert.equal(resolveNotificationIconUrl('data:image/png;base64,AAA'), '/pwa-192x192.png');
  assert.equal(resolveNotificationIconUrl('https://cdn.example.com/a.jpg'), 'https://cdn.example.com/a.jpg');
  assert.equal(resolveNotificationIconUrl('/pwa-192x192.png'), '/pwa-192x192.png');

  const dmPayload = buildDmNotificationPayload({
    conversation: {
      id: 'u1_u2',
      participantIds: ['u1', 'u2'],
      lastMessage: 'مرحبا بك في mimo',
      lastSenderId: 'u2',
      createdAtMs: 1000,
      updatedAtMs: 2000,
    },
    sender: {
      uid: 'u2',
      displayName: 'أحمد',
      avatarUrl: '',
    },
    language: 'ar',
  });
  assert.equal(dmPayload.title, 'أحمد');
  assert.equal(dmPayload.body, 'مرحبا بك في mimo');
  assert.equal(dmPayload.tag, 'mimo-dm-u1_u2');
  assert.equal(dmPayload.data.url, '/?tab=messages&conv=u1_u2&uid=u2');

  const activityNotif = {
    id: 'n1',
    recipientId: 'u1',
    actorId: 'u3',
    actorName: 'سارة',
    actorUsername: 'sara',
    actorAvatar: '',
    type: 'comment' as const,
    postId: 'post_5',
    previewText: 'منشور رائع!',
    read: false,
    createdAtMs: 3000,
  };
  assert.equal(
    shouldShowActivitySystemNotification({
      enabled: true,
      permission: 'granted',
      currentUserUid: 'u1',
      notification: activityNotif,
      blockedIds: new Set(),
    }),
    true
  );
  const activityPayload = buildActivityNotificationPayload({
    notification: activityNotif,
    language: 'ar',
  });
  assert.ok(activityPayload.title.includes('سارة'));
  assert.equal(activityPayload.body, 'منشور رائع!');
  assert.equal(activityPayload.data.url, '/?tab=feed&post=post_5&uid=u3');

  const ringingCall = {
    id: 'call_1',
    callerId: 'u2',
    calleeId: 'u1',
    callerName: 'أحمد',
    callerUsername: 'ahmed',
    callerAvatar: '',
    calleeName: 'أنا',
    calleeUsername: 'me',
    calleeAvatar: '',
    participantIds: ['u1', 'u2'] as [string, string],
    mode: 'video' as const,
    status: 'ringing' as const,
    offer: { type: 'offer' as const, sdp: 'v=0' },
    createdAtMs: 1000,
    updatedAtMs: 1000,
  };
  assert.equal(
    shouldShowCallSystemNotification({
      enabled: true,
      permission: 'granted',
      currentUserUid: 'u1',
      call: ringingCall,
      blockedIds: new Set(),
      pageVisible: true,
      pageFocused: true,
    }),
    false
  );
  assert.equal(
    shouldShowCallSystemNotification({
      enabled: true,
      permission: 'granted',
      currentUserUid: 'u1',
      call: ringingCall,
      blockedIds: new Set(),
      pageVisible: false,
      pageFocused: false,
    }),
    true
  );
  const callPayload = buildCallNotificationPayload({ call: ringingCall, language: 'en' });
  assert.ok(callPayload.title.includes('أحمد'));
  assert.equal(callPayload.requireInteraction, true);
  assert.equal(callPayload.data.tab, 'messages');

  assert.equal(computeTotalUnreadBadgeCount(3, 4), 7);
  assert.equal(computeTotalUnreadBadgeCount(-2, NaN), 0);

  for (const lang of ['ar', 'fr', 'en'] as const) {
    assert.ok(TRANSLATIONS[lang].pwa.notifSectionTitle.length > 0);
    assert.ok(TRANSLATIONS[lang].pwa.notifEnableBtn.length > 0);
    assert.ok(TRANSLATIONS[lang].pwa.notifPromptTitle.length > 0);
    assert.ok(TRANSLATIONS[lang].pwa.notifIncomingVideoCall('Ali').includes('Ali'));
  }

  const swSource = fs.readFileSync(path.resolve(process.cwd(), 'src/sw.ts'), 'utf8');
  assert.ok(swSource.includes("addEventListener('notificationclick'"));
  assert.ok(swSource.includes('MIMO_NOTIFICATION_CLICK'));
  assert.ok(swSource.includes('openWindow'));
});

test('OutgoingIceCandidateQueue buffers caller ICE candidates until call doc is ready and dedupes duplicates', () => {
  const queue = new OutgoingIceCandidateQueue(false);
  assert.equal(queue.isReady(), false);

  const dispatched: string[] = [];
  const cand1 = {
    callId: 'call_1_2',
    senderId: 'caller_1',
    candidate: 'candidate:1 1 UDP 2122252543 192.168.1.2 50000 typ host',
    sdpMid: '0',
    sdpMLineIndex: 0,
  };
  const cand2 = {
    callId: 'call_1_2',
    senderId: 'caller_1',
    candidate: 'candidate:2 1 UDP 1686052607 198.51.100.2 50001 typ srflx',
    sdpMid: '0',
    sdpMLineIndex: 0,
  };

  // Buffered before ready -> dispatch not called immediately
  assert.equal(queue.enqueueOrDispatch(cand1, (item) => dispatched.push(item.candidate)), false);
  // Duplicate ignored
  assert.equal(queue.enqueueOrDispatch(cand1, (item) => dispatched.push(item.candidate)), false);
  assert.equal(queue.enqueueOrDispatch(cand2, (item) => dispatched.push(item.candidate)), false);
  assert.equal(dispatched.length, 0);

  // Flush once call document exists
  const flushedCount = queue.markReadyAndFlush((item) => dispatched.push(item.candidate));
  assert.equal(flushedCount, 2);
  assert.equal(queue.isReady(), true);
  assert.deepEqual(dispatched, [cand1.candidate, cand2.candidate]);

  // Subsequent valid candidate dispatches immediately; invalid candidate rejected
  const cand3 = {
    callId: 'call_1_2',
    senderId: 'caller_1',
    candidate: 'candidate:3 1 UDP 1686052607 203.0.113.5 50002 typ srflx',
    sdpMid: '1',
    sdpMLineIndex: 1,
  };
  assert.equal(queue.enqueueOrDispatch(cand3, (item) => dispatched.push(item.candidate)), true);
  assert.equal(dispatched.length, 3);
  assert.equal(
    queue.enqueueOrDispatch({ callId: 'bad$id', senderId: 'caller_1', candidate: '' }, () => {}),
    false
  );

  queue.reset(false);
  assert.equal(queue.isReady(), false);
});

test('Post like reconciliation adds confirmed server likes, removes unliked posts, and keeps unchecked paginated likes', () => {
  const cached = new Set(['post_liked_keep', 'post_unliked_elsewhere', 'post_older_page']);
  const reconciled = reconcileCheckedPostLikes(cached, [
    { postId: 'post_liked_keep', liked: true },
    { postId: 'post_unliked_elsewhere', liked: false },
    { postId: 'post_newly_confirmed', liked: true },
  ]);

  assert.equal(reconciled.has('post_liked_keep'), true);
  assert.equal(reconciled.has('post_newly_confirmed'), true);
  assert.equal(reconciled.has('post_unliked_elsewhere'), false);
  // Older paginated post not yet checked remains cached
  assert.equal(reconciled.has('post_older_page'), true);
});

test('Follower post notifications build accurate previews, deep links, translations, and rules coverage', () => {
  assert.equal(isAllowedActivityNotificationType('post'), true);

  assert.equal(
    buildNewPostNotificationPreview({
      content: '   إطلاق ميزة جديدة في تطبيق mimo   ',
      mediaType: 'none',
    }),
    'إطلاق ميزة جديدة في تطبيق mimo'
  );
  assert.equal(
    buildNewPostNotificationPreview({
      content: '',
      mediaType: 'image',
      imageUrl: '/api/media/550e8400-e29b-41d4-a716-446655440001.jpg',
      photoFallback: 'نشر صورة جديدة',
    }),
    'نشر صورة جديدة'
  );
  assert.equal(
    buildNewPostNotificationPreview({
      content: '',
      mediaType: 'video',
      videoUrl: '/api/media/550e8400-e29b-41d4-a716-446655440002.mp4',
      videoFallback: 'نشر فيديو جديد',
    }),
    'نشر فيديو جديد'
  );

  const actor: UserProfile = {
    uid: 'u_author',
    displayName: 'طارق',
    username: 'tariq',
    bio: '',
    avatarUrl: '',
    visibility: 'public',
    followersCount: 10,
    followingCount: 2,
    postsCount: 5,
    createdAtMs: 1000,
    updatedAtMs: 1000,
  };

  const postNotif = buildLocalNotification({
    recipientId: 'u_follower',
    actor,
    type: 'post',
    postId: 'post_abc',
    previewText: 'نشرنا التحديث الجديد!',
    nowMs: 8000,
  });
  assert.ok(postNotif);
  assert.equal(postNotif.type, 'post');
  assert.equal(postNotif.postId, 'post_abc');
  assert.equal(postNotif.previewText, 'نشرنا التحديث الجديد!');

  const payload = buildActivityNotificationPayload({
    notification: postNotif,
    language: 'ar',
  });
  assert.ok(payload.title.includes('طارق'));
  assert.ok(payload.title.includes(TRANSLATIONS.ar.notifications.actionPost));
  assert.equal(payload.body, 'نشرنا التحديث الجديد!');
  assert.equal(payload.data.url, '/?tab=feed&post=post_abc&uid=u_author');

  const rulesSource = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(rulesSource.includes("'post'"));
  assert.ok(rulesSource.includes("incoming().type != 'post'"));
});

test('Notification sound chime rules, sequences, and audio translations exist across ar, fr, and en', () => {
  assert.equal(getNotificationToneSequence('dm').length >= 2, true);
  assert.equal(getNotificationToneSequence('activity').length >= 2, true);
  assert.equal(getNotificationToneSequence('call').length >= 3, true);

  const now = Date.now() + 10_000;
  assert.equal(shouldTriggerNotificationChime('dm', now, true, false), true);
  assert.equal(shouldTriggerNotificationChime('dm', now, false, false), false);
  assert.equal(shouldTriggerNotificationChime('dm', now, false, true), true);

  for (const lang of ['ar', 'fr', 'en'] as const) {
    const t = TRANSLATIONS[lang];
    assert.ok(t.notifications.actionPost.length > 0);
    assert.ok(t.notifications.postPhotoSummary.length > 0);
    assert.ok(t.notifications.postVideoSummary.length > 0);
    assert.ok(t.messages.callEnableAudioBtn.length > 0);
    assert.ok(t.messages.callReconnectingStatus.length > 0);
    assert.ok(t.messages.callNetworkFailedHint.length > 0);
    assert.ok(t.messages.callRetryIceBtn.length > 0);
    assert.ok(t.pwa.notifSoundToggleLabel.length > 0);
    assert.ok(t.pwa.notifSoundToggleHint.length > 0);
  }
});

test('Web Push subscription validation, URL sanitization, VAPID decoding, and actorId binding', () => {
  const validSub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc1234567890xyz',
    expirationTime: null,
    keys: {
      p256dh: 'BOr7x234567890abcdefABCDEF1234567890abcdef',
      auth: 'authSecret123456',
    },
  };
  assert.equal(isValidPushSubscriptionInput(validSub), true);
  assert.equal(
    isValidPushSubscriptionInput({
      ...validSub,
      endpoint: 'http://localhost:8080/push',
    }),
    false
  );
  assert.equal(
    isValidPushSubscriptionInput({
      ...validSub,
      endpoint: 'https://127.0.0.1/push',
    }),
    false
  );
  assert.equal(
    isValidPushSubscriptionInput({
      ...validSub,
      keys: { p256dh: 'short', auth: 'ok12345678' },
    }),
    false
  );

  // Target URL must strictly be same-origin relative path
  assert.equal(sanitizePushTargetUrl('/?tab=messages&conv=c1'), '/?tab=messages&conv=c1');
  assert.equal(sanitizePushTargetUrl('https://evil.example/phish'), '/');
  assert.equal(sanitizePushTargetUrl('//evil.example/phish'), '/');

  // Verified actorId overrides any spoofed actorId in payload
  const sanitized = sanitizeWebPushPayload(
    {
      title: 'أحمد',
      body: 'مرحبا بك',
      icon: 'javascript:alert(1)',
      data: {
        url: 'https://evil.example',
        tab: 'messages',
        kind: 'dm',
        conversationId: 'conv_123',
        actorId: 'spoofed_user',
      },
    },
    'verified_uid_999'
  );
  assert.ok(sanitized);
  assert.equal(sanitized.icon, '/pwa-192x192.png');
  assert.equal(sanitized.data.url, '/');
  assert.equal(sanitized.data.actorId, 'verified_uid_999');
  assert.equal(sanitized.data.kind, 'dm');
  assert.equal(sanitized.requireInteraction, false);

  const callPush = sanitizeWebPushPayload(
    {
      title: 'مكالمة واردة',
      body: 'اضغط للرد',
      data: { url: '/?tab=messages&call=c1', tab: 'messages', kind: 'call', callId: 'c1' },
    },
    'verified_uid_999'
  );
  assert.ok(callPush);
  assert.equal(callPush.requireInteraction, true);

  // VAPID base64url -> Uint8Array decoding
  const decoded = urlBase64ToUint8Array('SGVsbG8');
  assert.equal(decoded.length, 5);
  assert.equal(String.fromCharCode(...decoded), 'Hello');
});

test('WebRTC ICE server config normalization and ringing call freshness filter', () => {
  const defaultIce = normalizeIceServers();
  assert.equal(defaultIce.length, DEFAULT_STUN_ICE_SERVERS.length);

  const withTurn = normalizeIceServers(
    'turn:turn.example.com:3478, turns:turn.example.com:5349, http://invalid.url',
    'user1',
    'pass1'
  );
  assert.equal(withTurn.length, DEFAULT_STUN_ICE_SERVERS.length + 1);
  const turnServer = withTurn[withTurn.length - 1];
  assert.deepEqual(turnServer.urls, [
    'turn:turn.example.com:3478',
    'turns:turn.example.com:5349',
  ]);
  assert.equal(turnServer.username, 'user1');
  assert.equal(turnServer.credential, 'pass1');

  const now = 1_700_000_000_000;
  assert.equal(isRingingCallFresh({ status: 'ringing', createdAtMs: now - 15_000 }, now), true);
  assert.equal(isRingingCallFresh({ status: 'ringing', createdAtMs: now - 180_000 }, now), false);
  assert.equal(isRingingCallFresh({ status: 'ringing', createdAtMs: 0 }, now), true);
  assert.equal(isRingingCallFresh({ status: 'active', createdAtMs: now - 5_000 }, now), false);
});




