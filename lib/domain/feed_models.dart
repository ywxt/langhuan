import 'package:meta/meta.dart';

/// Expected result of adding a book to the local bookshelf.
///
/// Operational failures are thrown as exceptions and are deliberately not
/// represented here.
enum BookshelfAddResult { added, alreadyExists }

/// Expected result of removing a book from the local bookshelf.
///
/// Operational failures are thrown as exceptions and are deliberately not
/// represented here.
enum BookshelfRemoveResult { removed, notFound }

@immutable
class SearchResultModel {
  const SearchResultModel({
    required this.id,
    required this.title,
    required this.author,
    this.coverUrl,
    this.description,
  });

  final String id;
  final String title;
  final String author;
  final String? coverUrl;
  final String? description;
}

/// One event of an aggregated (all-feeds) search, flattened for the UI:
/// either [item] from [feedId], or that source's terminal [error].
@immutable
class AggregatedSearchEventModel {
  const AggregatedSearchEventModel({
    required this.feedId,
    required this.feedName,
    this.item,
    this.error,
  });

  final String feedId;
  final String feedName;
  final SearchResultModel? item;
  final String? error;
}

@immutable
class ChapterInfoModel {
  const ChapterInfoModel({required this.id, required this.title});

  final String id;
  final String title;
}

@immutable
class BookInfoModel {
  const BookInfoModel({
    required this.id,
    required this.title,
    required this.author,
    this.coverUrl,
    this.description,
  });

  final String id;
  final String title;
  final String author;
  final String? coverUrl;
  final String? description;
}

@immutable
class BookshelfItemModel {
  const BookshelfItemModel({
    required this.feedId,
    required this.sourceBookId,
    required this.title,
    required this.author,
    required this.addedAtUnixMs,
    this.feedEnabled = true,
    this.coverUrl,
    this.description,
    this.progressCurrentChapter,
    this.progressTotalChapters,
    this.progressChapterTitle,
    this.progressCurrentParagraph,
    this.progressTotalParagraphs,
  });

  final String feedId;
  final String sourceBookId;
  final String title;
  final String author;
  final int addedAtUnixMs;
  final bool feedEnabled;
  final String? coverUrl;
  final String? description;
  final int? progressCurrentChapter;
  final int? progressTotalChapters;
  final String? progressChapterTitle;
  final int? progressCurrentParagraph;
  final int? progressTotalParagraphs;

  /// A copy with the feed's enabled flag replaced.
  ///
  /// Used to keep shelved books in sync when their feed is paused or
  /// resumed without re-fetching the whole shelf.
  BookshelfItemModel withFeedEnabled(bool value) => BookshelfItemModel(
    feedId: feedId,
    sourceBookId: sourceBookId,
    title: title,
    author: author,
    addedAtUnixMs: addedAtUnixMs,
    feedEnabled: value,
    coverUrl: coverUrl,
    description: description,
    progressCurrentChapter: progressCurrentChapter,
    progressTotalChapters: progressTotalChapters,
    progressChapterTitle: progressChapterTitle,
    progressCurrentParagraph: progressCurrentParagraph,
    progressTotalParagraphs: progressTotalParagraphs,
  );

  double? get progressFraction {
    final current = progressCurrentChapter;
    final total = progressTotalChapters;
    if (current == null || total == null || total <= 0) return null;
    final currentParagraph = progressCurrentParagraph;
    final totalParagraphs = progressTotalParagraphs;
    if (currentParagraph != null &&
        totalParagraphs != null &&
        totalParagraphs > 0) {
      final chapterPart = (currentParagraph / totalParagraphs).clamp(0.0, 1.0);
      return ((current - 1 + chapterPart) / total).clamp(0.0, 1.0);
    }
    return (current / total).clamp(0.0, 1.0);
  }

  String get stableId => '$feedId:$sourceBookId';

  /// Chapter title of the last read position, when cached and non-blank.
  String? get progressChapterTitleOrNull {
    final title = progressChapterTitle?.trim();
    return (title == null || title.isEmpty) ? null : title;
  }
}

@immutable
class BookshelfUpdateModel {
  const BookshelfUpdateModel({
    required this.feedId,
    required this.sourceBookId,
    required this.newChapters,
    this.error,
  });

  final String feedId;
  final String sourceBookId;
  final int newChapters;

  /// Non-null when this book's check failed (dead source, network, auth).
  final String? error;
}

@immutable
class ReadingProgressModel {
  const ReadingProgressModel({
    required this.feedId,
    required this.bookId,
    required this.chapterId,
    required this.paragraphId,
    this.paragraphCharOffset = 0,
    required this.updatedAtMs,
  });

  final String feedId;
  final String bookId;
  final String chapterId;
  final String paragraphId;

  /// Character offset of the page-leading character within the paragraph
  /// (horizontal mode). Lets restore land on the exact page when a paragraph
  /// spans two pages; 0 means the paragraph's start.
  final int paragraphCharOffset;

  final int updatedAtMs;
}

@immutable
class BookmarkModel {
  const BookmarkModel({
    required this.id,
    required this.feedId,
    required this.bookId,
    required this.chapterId,
    required this.paragraphId,
    required this.paragraphName,
    required this.paragraphPreview,
    required this.label,
    required this.createdAtMs,
  });

  final String id;
  final String feedId;
  final String bookId;
  final String chapterId;
  final String paragraphId;
  final String paragraphName;
  final String paragraphPreview;
  final String label;
  final int createdAtMs;
}

enum FeedAuthStatusModel { loggedIn, loggedOut, expired, unsupported }

/// A verification page a feed requested interactively (reducer `webview`
/// step). The Rust side parks the originating operation until the prompt
/// is answered.
@immutable
class WebviewPromptModel {
  const WebviewPromptModel({
    required this.requestId,
    required this.feedId,
    required this.feedName,
    required this.url,
    required this.userAgent,
    this.title,
  });

  final int requestId;
  final String feedId;
  final String feedName;
  final String url;
  final String userAgent;
  final String? title;
}

@immutable
class FeedAuthEntryModel {
  const FeedAuthEntryModel({
    required this.url,
    required this.userAgent,
    this.title,
  });

  final String url;
  final String userAgent;
  final String? title;
}
