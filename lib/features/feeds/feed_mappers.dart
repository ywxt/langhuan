import '../../data/paragraph_id.dart';
import '../../domain/feed_models.dart';
import '../../src/rust/api/types.dart';

SearchResultModel searchResultFromRust(SearchResultItem item) =>
    SearchResultModel(
      id: item.id,
      title: item.title,
      author: item.author,
      coverUrl: item.coverUrl,
      description: item.description,
    );

AggregatedSearchEventModel aggregatedSearchEventFromRust(
  AggregatedSearchEvent event,
) => switch (event) {
  AggregatedSearchEvent_Item(:final feedId, :final feedName, :final item) =>
    AggregatedSearchEventModel(
      feedId: feedId,
      feedName: feedName,
      item: searchResultFromRust(item),
    ),
  AggregatedSearchEvent_FeedError(
    :final feedId,
    :final feedName,
    :final error,
  ) =>
    AggregatedSearchEventModel(
      feedId: feedId,
      feedName: feedName,
      error: error,
    ),
};

ChapterInfoModel chapterInfoFromRust(ChapterItem item) =>
    ChapterInfoModel(id: item.id, title: item.title);

BookInfoModel bookInfoFromRust(BookInfo info) => BookInfoModel(
  id: info.id,
  title: info.title,
  author: info.author,
  coverUrl: info.coverUrl,
  description: info.description,
);

BookshelfItemModel bookshelfItemFromRust(BookshelfListItem item) =>
    BookshelfItemModel(
      feedId: item.feedId,
      sourceBookId: item.sourceBookId,
      title: item.title,
      author: item.author,
      addedAtUnixMs: item.addedAtUnixMs,
      feedEnabled: item.feedEnabled,
      coverUrl: item.coverUrl,
      description: item.descriptionSnapshot,
      progressCurrentChapter: item.progressCurrentChapter,
      progressTotalChapters: item.progressTotalChapters,
      progressChapterTitle: item.progressChapterTitle,
      progressCurrentParagraph: item.progressCurrentParagraph,
      progressTotalParagraphs: item.progressTotalParagraphs,
    );

BookshelfUpdateModel bookshelfUpdateFromRust(BookshelfUpdateItem item) =>
    BookshelfUpdateModel(
      feedId: item.feedId,
      sourceBookId: item.sourceBookId,
      newChapters: item.newChapters,
      error: item.error,
    );

ReadingProgressModel readingProgressFromRust(ReadingProgressItem item) =>
    ReadingProgressModel(
      feedId: item.feedId,
      bookId: item.bookId,
      chapterId: item.chapterId,
      paragraphId: item.paragraphId?.toStringValue() ?? '',
      paragraphCharOffset: item.paragraphCharOffset,
      updatedAtMs: item.updatedAtMs,
    );

BookmarkModel bookmarkFromRust(BookmarkItem item) => BookmarkModel(
  id: item.id,
  feedId: item.feedId,
  bookId: item.bookId,
  chapterId: item.chapterId,
  paragraphId: item.paragraphId?.toStringValue() ?? '',
  paragraphName: item.paragraphName,
  paragraphPreview: item.paragraphPreview,
  label: item.label,
  createdAtMs: item.createdAtMs,
);

WebviewPromptModel webviewPromptFromRust(WebviewPrompt prompt) =>
    WebviewPromptModel(
      requestId: prompt.requestId,
      feedId: prompt.feedId,
      feedName: prompt.feedName,
      url: prompt.url,
      userAgent: prompt.userAgent,
      title: prompt.title,
    );
