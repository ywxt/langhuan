import '../../data/paragraph_id.dart';
import '../../data/reader_source.dart';
import '../../domain/feed_models.dart';
import '../../shared/chapter_cache_changes.dart';
import '../../src/rust/api/auth.dart' as rust_auth;
import '../../src/rust/api/bookmark.dart' as rust_bookmark;
import '../../src/rust/api/bookshelf.dart' as rust_bookshelf;
import '../../src/rust/api/cache.dart' as rust_cache;
import '../../src/rust/api/comments.dart' as rust_comments;
import '../../src/rust/api/feed_stream.dart' as rust_stream;
import '../../src/rust/api/reading_progress.dart' as rust_progress;
import '../../src/rust/api/registry.dart' as rust_registry;
import '../../src/rust/api/transfer.dart' as rust_transfer;
import '../../src/rust/api/types.dart';
import '../../src/rust/api/webview.dart' as rust_webview;
import 'feed_mappers.dart';
import 'feed_preview_model.dart';
import 'pull_stream.dart';

/// Wraps FRB-generated Rust API calls into a convenient service layer.
class FeedService implements ReaderSource {
  FeedService._();

  static final FeedService instance = FeedService._();

  // -------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------

  /// Pull up to 20 results per bridge call, preserving pagination and cancellation.
  Stream<List<SearchResultModel>> search({
    required String feedId,
    required String keyword,
  }) {
    return pullStream(
      () => rust_stream.openSearchStream(feedId: feedId, keyword: keyword),
      (stream) => stream.nextBatch(),
      (stream) => stream.cancel(),
    ).map((items) => items.map(searchResultFromRust).toList(growable: false));
  }

  /// Search every installed feed concurrently. Each event carries its
  /// source; a failing source yields an event with its error set instead of
  /// ending the stream. Each bridge pull returns a List of up to 20 events.
  Stream<List<AggregatedSearchEventModel>> searchAll({
    required String keyword,
  }) {
    return pullStream(
      () => rust_stream.openAggregatedSearchStream(keyword: keyword),
      (stream) => stream.nextBatch(),
      (stream) => stream.cancel(),
    ).map(
      (events) =>
          events.map(aggregatedSearchEventFromRust).toList(growable: false),
    );
  }

  // -------------------------------------------------------------------------
  // Chapters
  // -------------------------------------------------------------------------

  @override
  Future<List<ChapterInfoModel>> chapters({
    required String feedId,
    required String bookId,
    bool forceRefresh = false,
  }) async {
    final items = await rust_stream.chapters(
      feedId: feedId,
      bookId: bookId,
      forceRefresh: forceRefresh,
    );
    return items.map(chapterInfoFromRust).toList(growable: false);
  }

  // -------------------------------------------------------------------------
  // Book info
  // -------------------------------------------------------------------------

  Future<BookInfoModel> bookInfo({
    required String feedId,
    required String bookId,
    bool forceRefresh = false,
  }) async {
    final info = await rust_stream.bookInfo(
      feedId: feedId,
      bookId: bookId,
      forceRefresh: forceRefresh,
    );
    return bookInfoFromRust(info);
  }

  // -------------------------------------------------------------------------
  // Paragraphs
  // -------------------------------------------------------------------------

  Future<rust_comments.CommentSupport> commentSupport(String feedId) =>
      rust_comments.commentSupport(feedId: feedId);

  Future<rust_comments.CommentPage> commentsPage({
    required String feedId,
    required String bookId,
    required String chapterId,
    String? paragraphId,
    String? parentId,
    String? cursorJson,
  }) => rust_comments.getCommentsPage(
    feedId: feedId,
    bookId: bookId,
    chapterId: chapterId,
    paragraphId: paragraphId,
    parentId: parentId,
    cursorJson: cursorJson,
  );

  @override
  Future<rust_comments.CommentRequest> openCommentsPage({
    required String feedId,
    required String bookId,
    required String chapterId,
    String? paragraphId,
    String? parentId,
    String? cursorJson,
  }) => rust_comments.openCommentsPage(
    feedId: feedId,
    bookId: bookId,
    chapterId: chapterId,
    paragraphId: paragraphId,
    parentId: parentId,
    cursorJson: cursorJson,
  );

  Future<List<String>> cachedChapterIds({
    required String feedId,
    required String bookId,
  }) => rust_cache.cachedChapterIds(feedId: feedId, bookId: bookId);

  @override
  Future<List<ParagraphContent>> paragraphs({
    required String feedId,
    required String bookId,
    required String chapterId,
    bool forceRefresh = false,
  }) => trackChapterCacheChange(
    () => rust_stream.paragraphs(
      feedId: feedId,
      bookId: bookId,
      chapterId: chapterId,
      forceRefresh: forceRefresh,
    ),
    feedId: feedId,
    bookId: bookId,
  );

  // -------------------------------------------------------------------------
  // Bookshelf
  // -------------------------------------------------------------------------

  /// Add a book to the bookshelf.
  ///
  /// [title]/[author]/[coverUrl]/[description] form the display snapshot the
  /// shelf renders from — taken from the search result or detail page the
  /// user is looking at.
  Future<BookshelfAddResult> addToBookshelf({
    required String feedId,
    required String sourceBookId,
    required String title,
    required String author,
    String? coverUrl,
    String? description,
  }) async {
    final outcome = await rust_bookshelf.bookshelfAdd(
      feedId: feedId,
      sourceBookId: sourceBookId,
      title: title,
      author: author,
      coverUrl: coverUrl,
      description: description,
    );
    return switch (outcome) {
      BookshelfAddOutcome.added => BookshelfAddResult.added,
      BookshelfAddOutcome.alreadyExists => BookshelfAddResult.alreadyExists,
    };
  }

  Future<BookshelfRemoveResult> removeFromBookshelf({
    required String feedId,
    required String sourceBookId,
  }) async {
    final outcome = await trackChapterCacheChange(
      () => rust_bookshelf.bookshelfRemove(
        feedId: feedId,
        sourceBookId: sourceBookId,
      ),
      feedId: feedId,
      bookId: sourceBookId,
    );
    return switch (outcome) {
      BookshelfRemoveOutcome.removed => BookshelfRemoveResult.removed,
      BookshelfRemoveOutcome.notFound => BookshelfRemoveResult.notFound,
    };
  }

  Future<List<BookshelfItemModel>> listBookshelf() async {
    final items = await rust_bookshelf.bookshelfList();
    final result = items.map(bookshelfItemFromRust).toList(growable: false);
    result.sort((a, b) => b.addedAtUnixMs.compareTo(a.addedAtUnixMs));
    return result;
  }

  /// Check every shelved book for new chapters; emits one item per book as
  /// each check completes.
  Stream<BookshelfUpdateModel> bookshelfUpdates() {
    return pullStream(
      rust_bookshelf.openBookshelfUpdatesStream,
      (stream) => stream.next(),
      (stream) => stream.cancel(),
    ).map(bookshelfUpdateFromRust);
  }

  /// Record the chapter count the user has just seen, clearing the book's
  /// update badge until new chapters appear.
  Future<void> markBookshelfSeen({
    required String feedId,
    required String sourceBookId,
    required int chapterCount,
  }) async {
    try {
      await rust_bookshelf.markBookshelfSeen(
        feedId: feedId,
        sourceBookId: sourceBookId,
        chapterCount: chapterCount,
      );
    } on BridgeError {
      // Marking seen is best-effort: a failure only means the badge may
      // re-appear on the next check.
    }
  }

  // -------------------------------------------------------------------------
  // Reading progress
  // -------------------------------------------------------------------------

  @override
  Future<ReadingProgressModel?> getReadingProgress({
    required String feedId,
    required String bookId,
  }) async {
    final item = await rust_progress.getReadingProgress(
      feedId: feedId,
      bookId: bookId,
    );
    return item != null ? readingProgressFromRust(item) : null;
  }

  @override
  Future<void> setReadingProgress({
    required String feedId,
    required String bookId,
    required String chapterId,
    required String paragraphId,
    int paragraphCharOffset = 0,
    required int updatedAtMs,
  }) {
    return rust_progress.setReadingProgress(
      feedId: feedId,
      bookId: bookId,
      chapterId: chapterId,
      paragraphId: paragraphIdFromString(paragraphId),
      paragraphCharOffset: paragraphCharOffset,
      updatedAtMs: updatedAtMs,
    );
  }

  // -------------------------------------------------------------------------
  // Bookmarks
  // -------------------------------------------------------------------------

  Future<List<BookmarkModel>> listBookmarks({
    required String feedId,
    required String bookId,
  }) async {
    final items = await rust_bookmark.listBookmarks(
      feedId: feedId,
      bookId: bookId,
    );
    final result = items.map(bookmarkFromRust).toList(growable: false);
    result.sort((a, b) => b.createdAtMs.compareTo(a.createdAtMs));
    return result;
  }

  Future<BookmarkModel> addBookmark({
    required String feedId,
    required String bookId,
    required String chapterId,
    required String paragraphId,
    required String paragraphName,
    required String paragraphPreview,
    String label = '',
  }) async {
    final item = await rust_bookmark.addBookmark(
      feedId: feedId,
      bookId: bookId,
      chapterId: chapterId,
      paragraphId: paragraphIdFromString(paragraphId),
      paragraphName: paragraphName,
      paragraphPreview: paragraphPreview,
      label: label,
    );
    return bookmarkFromRust(item);
  }

  Future<bool> removeBookmark({required String id}) {
    return rust_bookmark.removeBookmark(id: id);
  }

  // -------------------------------------------------------------------------
  // Feed list
  // -------------------------------------------------------------------------

  Future<List<FeedMetaItem>> listFeeds() {
    return rust_registry.listFeeds();
  }

  /// Pause (`enabled = false`) or resume a feed. Paused feeds are excluded
  /// from aggregated search and bookshelf update checks; explicit
  /// single-feed actions keep working.
  Future<void> setFeedEnabled({required String feedId, required bool enabled}) {
    return rust_registry.setFeedEnabled(feedId: feedId, enabled: enabled);
  }

  // -------------------------------------------------------------------------
  // Feed export / import
  // -------------------------------------------------------------------------

  /// Every installed feed — scripts included — as a portable JSON document
  /// [FeedService.importFeeds] accepts back.
  Future<String> exportFeeds() {
    return rust_transfer.exportFeeds();
  }

  /// Parse a feed export and classify each entry against the installed
  /// registry, without installing anything.
  Future<List<FeedImportEntry>> previewImportFeeds(String json) {
    return rust_transfer.previewImportFeeds(json: json);
  }

  /// Install every feed from an export. Entries already installed at the
  /// exact same version and content are skipped; each other entry installs
  /// independently, and failures are collected per entry.
  Future<FeedImportOutcome> importFeeds(String json) {
    return trackChapterCacheChange(() => rust_transfer.importFeeds(json: json));
  }

  // -------------------------------------------------------------------------
  // Feed install
  // -------------------------------------------------------------------------

  Future<FeedPreviewModel> previewFromUrl(String url) async {
    final info = await rust_registry.previewFeedFromUrl(url: url);
    return _toPreviewModel(info);
  }

  Future<FeedPreviewModel> previewFromFile(String path) async {
    final info = await rust_registry.previewFeedFromFile(path: path);
    return _toPreviewModel(info);
  }

  /// Confirm installation of a previously previewed feed.
  ///
  /// [requestId] is the feed id returned by the preview call.
  Future<void> installFeed(String requestId) {
    return trackChapterCacheChange(
      () => rust_registry.installFeed(requestId: requestId),
    );
  }

  Future<void> removeFeed(String feedId) {
    return trackChapterCacheChange(
      () => rust_registry.removeFeed(feedId: feedId),
      feedId: feedId,
    );
  }

  FeedPreviewModel _toPreviewModel(FeedPreviewInfo info) {
    return FeedPreviewModel(
      requestId: info.id,
      id: info.id,
      name: info.name,
      version: info.version,
      author: info.author,
      description: info.description,
      baseUrl: info.baseUrl,
      accessDomains: info.accessDomains.toList(growable: false),
      currentVersion: info.currentVersion,
      contentMatchesInstalled: info.contentMatchesInstalled,
      versionChange: info.versionChange,
      script: info.script,
    );
  }

  // -------------------------------------------------------------------------
  // Feed auth
  // -------------------------------------------------------------------------

  Future<bool> isFeedAuthSupported(String feedId) async {
    final cap = await rust_auth.feedAuthCapability(feedId: feedId);
    return cap == AuthCapability.supported;
  }

  Future<FeedAuthEntryModel?> getFeedAuthEntry(String feedId) async {
    final entry = await rust_auth.feedAuthEntry(feedId: feedId);
    if (entry == null) return null;
    return FeedAuthEntryModel(
      url: entry.url,
      userAgent: entry.userAgent,
      title: entry.title,
    );
  }

  Future<void> submitFeedAuthPage({
    required String feedId,
    required String currentUrl,
    required String response,
    required List<(String, String)> responseHeaders,
    required List<CookieEntry> cookies,
  }) {
    return rust_auth.feedAuthSubmitPage(
      feedId: feedId,
      currentUrl: currentUrl,
      response: response,
      responseHeaders: responseHeaders,
      cookies: cookies,
    );
  }

  Future<FeedAuthStatusModel> getFeedAuthStatus(String feedId) async {
    final status = await rust_auth.feedAuthStatus(feedId: feedId);
    return switch (status) {
      AuthStatus.loggedIn => FeedAuthStatusModel.loggedIn,
      AuthStatus.expired => FeedAuthStatusModel.expired,
      AuthStatus.loggedOut => FeedAuthStatusModel.loggedOut,
    };
  }

  Future<void> clearFeedAuth(String feedId) {
    return rust_auth.feedAuthClear(feedId: feedId);
  }

  // -------------------------------------------------------------------------
  // WebView verification prompts
  // -------------------------------------------------------------------------

  /// Opens the single app-wide verification prompt stream. The coordinator
  /// presents each prompt and answers it via [completeWebview] or
  /// [cancelWebview].
  Future<rust_webview.WebviewPromptStream> openWebviewPromptStream() {
    return rust_webview.openWebviewPromptStream();
  }

  /// Delivers the page snapshot after the user finished verifying. Returns
  /// `false` when the request id is no longer pending.
  Future<bool> completeWebview({
    required int requestId,
    required String currentUrl,
    required String html,
    required List<CookieEntry> cookies,
  }) {
    return rust_webview.completeWebview(
      requestId: requestId,
      currentUrl: currentUrl,
      html: html,
      cookies: cookies,
    );
  }

  /// Reports that the user abandoned the verification page. Returns `false`
  /// when the request id is no longer pending.
  Future<bool> cancelWebview(int requestId) {
    return rust_webview.cancelWebview(requestId: requestId);
  }
}
