import 'dart:typed_data';

import '../api/transport.dart';

const maxPhoto = 16 * 1024 * 1024;
String imageType(Uint8List bytes) {
  if (bytes.length > maxPhoto) throw const Problem('单张照片不能超过 16 MB。');
  bool starts(List<int> magic, [int offset = 0]) {
    if (bytes.length < magic.length + offset) return false;
    for (int i = 0; i < magic.length; i++) {
      if (bytes[offset + i] != magic[i]) return false;
    }
    return true;
  }

  if (starts([255, 216, 255])) return 'image/jpeg';
  if (starts([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
  if (starts('RIFF'.codeUnits) && starts('WEBP'.codeUnits, 8)) {
    return 'image/webp';
  }
  if (bytes.length >= 12 && starts('ftyp'.codeUnits, 4)) {
    final brand = String.fromCharCodes(bytes.sublist(8, 12));
    if (['heic', 'heix', 'hevc', 'hevx'].contains(brand)) return 'image/heic';
    if (['mif1', 'msf1'].contains(brand)) return 'image/heif';
  }
  throw const Problem('请选择 JPEG、PNG、WebP 或 HEIC 图片。');
}
