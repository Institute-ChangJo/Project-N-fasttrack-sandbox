// 샌드박스가 불러올 스크립트 목록. 새 씬은 scenes/ 에 만들고 여기에 한 줄 추가.
// (index.html은 Pages에 10분 캐시되므로 목록을 이 파일로 분리해 매번 새로 받는다)
window.NSB_FILES = [
  'core/ecs.js', 'core/engine.js', 'core/physics.js',
  'scenes/signal-range.js',
  'scenes/terrain-drill.js',
];
