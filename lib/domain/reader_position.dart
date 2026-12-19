/// How the reader advances through content.
///
/// Order matters: index 0 is the default for existing readers.
enum ReaderPageMode { horizontal, vertical }

class ReaderPosition {
  const ReaderPosition({
    required this.chapterId,
    required this.paragraphId,
    this.paragraphOffset = 0,
    this.charOffset = 0,
    this.isPlaceholder = false,
  });

  final String chapterId;
  final String paragraphId;
  final double paragraphOffset;

  /// Loading and error slots identify the visible chapter but are not
  /// reading positions that should replace saved progress.
  final bool isPlaceholder;

  /// Character offset of the page-leading character within the paragraph
  /// (horizontal mode). Distinguishes a paragraph's start page from its
  /// continuation page so progress can be restored page-precisely.
  final int charOffset;

  bool isNear(ReaderPosition other, double epsilon) {
    return chapterId == other.chapterId &&
        paragraphId == other.paragraphId &&
        (paragraphOffset - other.paragraphOffset).abs() <= epsilon &&
        charOffset == other.charOffset;
  }
}

/// What the position within a chapter is counted in: pages (horizontal
/// mode) or paragraphs (vertical mode).
enum ReaderProgressUnit { page, paragraph }

/// The active chapter's live position.
///
/// * horizontal mode — [unit] is [ReaderProgressUnit.page]; the count is
///   final once the chapter's pagination job completes, and provisional
///   while it runs (the count only grows).
/// * vertical mode — [unit] is [ReaderProgressUnit.paragraph], the same
///   granularity the bookshelf's whole-book percentage uses, so both
///   surfaces agree on one reading position.
class ReaderChapterProgress {
  const ReaderChapterProgress({
    required this.chapterId,
    required this.unitIndex,
    required this.unitCount,
    this.unit = ReaderProgressUnit.page,
  });

  final String chapterId;

  /// What [unitIndex] and [unitCount] count.
  final ReaderProgressUnit unit;

  /// 0-based index of the active page or paragraph within its chapter.
  final int unitIndex;

  /// Page or paragraph count of the chapter.
  final int unitCount;

  @override
  bool operator ==(Object other) =>
      other is ReaderChapterProgress &&
      other.chapterId == chapterId &&
      other.unit == unit &&
      other.unitIndex == unitIndex &&
      other.unitCount == unitCount;

  @override
  int get hashCode => Object.hash(chapterId, unit, unitIndex, unitCount);

  @override
  String toString() =>
      'ReaderChapterProgress($chapterId, ${unitIndex + 1}/$unitCount ${unit.name})';
}
