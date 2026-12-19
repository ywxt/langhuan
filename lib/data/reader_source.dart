import '../domain/feed_models.dart';
import '../src/rust/api/comments.dart' show CommentRequest;
import '../src/rust/api/types.dart' show ParagraphContent;

/// Operations used by reading, narration and chapter discussions.
abstract interface class ReaderSource {
  Future<List<ChapterInfoModel>> chapters({
    required String feedId,
    required String bookId,
    bool forceRefresh = false,
  });

  Future<List<ParagraphContent>> paragraphs({
    required String feedId,
    required String bookId,
    required String chapterId,
    bool forceRefresh = false,
  });

  Future<CommentRequest> openCommentsPage({
    required String feedId,
    required String bookId,
    required String chapterId,
    String? paragraphId,
    String? parentId,
    String? cursorJson,
  });

  Future<ReadingProgressModel?> getReadingProgress({
    required String feedId,
    required String bookId,
  });

  Future<void> setReadingProgress({
    required String feedId,
    required String bookId,
    required String chapterId,
    required String paragraphId,
    int paragraphCharOffset = 0,
    required int updatedAtMs,
  });
}
