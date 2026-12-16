const genreLabels: Record<string, string> = {
  action: 'Hành động', adventure: 'Phiêu lưu', animation: 'Hoạt hình', comedy: 'Hài', crime: 'Tội phạm',
  documentary: 'Tài liệu', drama: 'Chính kịch', family: 'Gia đình', fantasy: 'Giả tưởng', history: 'Lịch sử',
  horror: 'Kinh dị', music: 'Âm nhạc', mystery: 'Bí ẩn', romance: 'Lãng mạn', 'science fiction': 'Khoa học viễn tưởng',
  'tv movie': 'Phim truyền hình', thriller: 'Giật gân', war: 'Chiến tranh', western: 'Miền Tây',
};

export function localizeGenre(value: string) {
  return genreLabels[value.trim().toLocaleLowerCase()] ?? value;
}
