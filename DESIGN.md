# データフィールドマッピング・変換フロー図生成ツール 実装仕様書

## 1. 目的

メッセージのフィールド定義と、プログラムによるデータ変換仕様を構造化されたデータとして記述し、フィールド単位のデータフローを可視化した静的HTMLドキュメントを生成するツールを開発する。

一般的なフローチャートではなく、スプレッドシート上に複数の表を配置し、それぞれの表の行を線で接続するような表現を実現する。

主な用途は、複数のメッセージフォーマットと、それらを変換するプログラムの設計仕様の可視化である。

## 2. 基本要件

- メッセージのフィールド定義を表として表示する。
- プログラムが担当する変換処理を表として表示する。
- フィールドと変換処理を行単位で線によって接続する。
- 複数の入力フィールドの合流と、複数の出力フィールドへの分岐を表現する。
- 一つのメッセージを複数のプログラムが参照できるようにする。
- 変換後のメッセージを別のプログラムの入力として利用できるようにする。
- 表を縦方向・横方向の両方に配置できるようにする。
- 複数のフィールドや変換処理の論理的なまとまりを、縦方向に結合されたセルで表現する。
- すべての表と接続線を同時に表示する。
- 生成物は静的HTMLとし、閲覧時のJavaScript実行を必要としない。

MermaidやGraphvizの既存の描画形式に仕様を合わせることはしない。

## 3. 技術構成

以下を基本構成とする。

- 実装言語：TypeScript
- 実行環境：Node.js
- 入力形式：YAML
- 出力形式：HTML、CSS、SVG
- 実行形式：CLI
- テスト：Vitest

Reactなどのフロントエンドフレームワークは必須としない。

HTMLのtable要素を使用して表を描画し、SVGを使用して接続線を描画する。

レイアウトおよび接続線の座標はHTML生成時に確定させる。

## 4. データモデル

仕様を記述するドメインモデルと、HTMLを生成するための描画モデルを分離する。

### 4.1 MessageType

メッセージフォーマットを定義する。

保持する情報：

- ID
- 表示名
- 説明
- フィールドの順序付きリスト
- フィールドグループのリスト

### 4.2 Field

メッセージを構成する個々のフィールドを定義する。

保持する情報：

- ID
- 表示名
- データ型
- 桁数または長さ
- 必須・任意
- 説明
- 必要に応じて追加の属性

フィールドはフラットなリストとして定義する。論理的なグループ化のためにフィールドをネストさせない。

### 4.3 FieldGroup

複数のフィールドの論理的なまとまりを定義する。

保持する情報：

- ID
- 表示名
- 説明
- 所属するフィールドのID
- 分類軸またはグループ列のID

グループはメッセージの物理的なデータ構造とは独立した注釈である。

複数のグループ列を定義できるようにする。同じ分類軸内ではグループの重複を許可しない。

一つの結合セルに対応するフィールドは、表の中で連続している必要がある。

HTMLのrowspanは入力データには記述せず、フィールドの所属関係から算出する。

### 4.4 Message

データフロー上に登場するメッセージを表す。

保持する情報：

- ID
- 表示名
- MessageTypeへの参照
- 説明

同一のMessageTypeを参照する複数のMessageを定義できるようにする。

例えば、受信時点と変換後のメッセージが同じフォーマットであっても、データフロー上では異なるMessageとして扱う。

### 4.5 Program

変換処理を担当するプログラムを定義する。

保持する情報：

- ID
- 表示名
- 説明
- 変換処理の順序付きリスト
- 変換処理のグループ定義

一つのProgramは一つの表として描画する。

### 4.6 Operation

プログラムが担当する個々の変換処理を定義する。

保持する情報：

- ID
- 表示名
- 入力フィールドの参照リスト
- 出力フィールドの参照リスト
- 変換内容の説明
- 任意の変換式
- 任意の条件

入力および出力フィールドは、MessageのIDとFieldのIDの組み合わせで参照する。

次のすべての関係を表現できるようにする。

| 入力数 | 出力数 | 用途 |
|---|---|---|
| 1 | 1 | コピー、型変換 |
| N | 1 | 結合、演算 |
| 1 | N | 分解、分岐 |
| N | M | 複合変換 |
| 0 | N | 定数、システム生成値 |
| N | 0 | 明示的な破棄、出力を伴わない処理 |

Operationは実行可能なコードではなく、データ変換仕様を記述するための要素とする。

一つのOperationはプログラムの表における一つの行に対応する。

出力ごとに入力への依存関係が異なる場合は、Operationを分割して定義する。

### 4.7 OperationGroup

複数のOperationを、関数、モジュール、処理区分などの単位でグループ化する。

FieldGroupと同様に、表の縦方向のセル結合として描画する。

### 4.8 Diagram

表示対象とレイアウトを定義する。

保持する情報：

- ID
- 表示名
- 表示するMessageおよびProgram
- 各表の配置
- 表の間隔
- 必要に応じた表示設定

ドメインモデルに座標や表のサイズなどの描画情報を含めない。

## 5. YAMLの記述例

以下のようなYAMLを入力として利用できるようにする。

```yaml
message_types:
  - id: incoming_request
    name: Incoming Request
    fields:
      - id: pan
        type: N16
      - id: expiry
        type: N4
      - id: amount
        type: N12
      - id: currency
        type: N3
      - id: local_date
        type: N8
      - id: local_time
        type: N6

    groups:
      - id: card
        name: カード情報
        column: category
        fields: [pan, expiry]

      - id: monetary
        name: 金額情報
        column: category
        fields: [amount, currency]

      - id: datetime
        name: 取引日時
        column: category
        fields: [local_date, local_time]

  - id: normalized_request
    name: Normalized Request
    fields:
      - id: card_number
        type: string
      - id: amount
        type: integer
      - id: transaction_datetime
        type: string

  - id: validation_result
    name: Validation Result
    fields:
      - id: valid
        type: boolean

  - id: audit_record
    name: Audit Record
    fields:
      - id: transaction_date
        type: string

messages:
  - id: received
    type: incoming_request

  - id: normalized
    type: normalized_request

  - id: validated
    type: validation_result

  - id: audit
    type: audit_record

programs:
  - id: normalizer
    name: Normalizer

    operations:
      - id: copy_pan
        name: PAN設定
        inputs:
          - received.pan
        outputs:
          - normalized.card_number

      - id: convert_amount
        name: 金額変換
        inputs:
          - received.amount
          - received.currency
        outputs:
          - normalized.amount

      - id: combine_datetime
        name: 取引日時生成
        inputs:
          - received.local_date
          - received.local_time
        outputs:
          - normalized.transaction_datetime

    groups:
      - id: convert
        name: convert_request()
        column: function
        operations:
          - copy_pan
          - convert_amount
          - combine_datetime

  - id: validator
    name: Validator

    operations:
      - id: validate
        inputs:
          - normalized.card_number
          - normalized.amount
        outputs:
          - validated.valid

  - id: audit_writer
    name: Audit Writer

    operations:
      - id: extract_date
        inputs:
          - received.local_date
        outputs:
          - audit.transaction_date

diagrams:
  - id: authorization_flow
    name: Authorization Data Flow

    layout:
      column_gap: 120
      row_gap: 80

    placements:
      - ref: received
        row: 0
        column: 0

      - ref: normalizer
        row: 0
        column: 1

      - ref: normalized
        row: 0
        column: 2

      - ref: validator
        row: 0
        column: 3

      - ref: validated
        row: 0
        column: 4

      - ref: audit_writer
        row: 1
        column: 1

      - ref: audit
        row: 1
        column: 2
```

この例では、receivedをnormalizerとaudit_writerがそれぞれ参照する。また、normalizerの出力であるnormalizedをvalidatorが参照する。

プログラム間の依存関係は、Operationの入力および出力から導出する。別途プログラム間の接続関係を定義する必要はない。

## 6. 描画モデル

ドメインモデルを以下の汎用的な描画モデルに変換する（`src/diagram/model.ts`）。

```typescript
interface Diagram {
  id: string;
  title: string;
  description?: string;
  tables: Table[];
  edges: Edge[];
  placements: Placement[];
  layout: { columnGap: number; rowGap: number };
}

interface Table {
  id: string;
  title: string;
  subtitle?: string;          // 例: "received : incoming_request"
  kind: "message" | "program";
  columns: Column[];
  rows: Row[];
  ports: Port[];
}

interface Column {
  id: string;
  title: string;
  width: number;
  role?: "group" | "data";    // グループ列は縦方向に結合され、太字で描画する
}

interface Row {
  id: string;
  cells: Cell[];              // この行から始まるセルのみ。rowSpanで覆われる行ではセルを省略する
}

interface Cell {
  columnId: string;
  text: string;
  rowSpan?: number;
  colSpan?: number;
  code?: boolean;             // 等幅フォントで描画する
}

interface Port {
  id: string;                 // "<tableId>/<rowId>/L" または "<tableId>/<rowId>/R"
  rowId: string;
  side: "left" | "right";
}

interface Edge {
  id: string;                 // "<program>.<operation><-<message>.<field>" など
  source: string;             // 既定の起点Port（起点行の右側）
  target: string;             // 既定の終点Port（終点行の左側）
  label?: string;
  kind?: "input" | "output";
}

interface Placement {
  tableId: string;
  row: number;
  column: number;
}

interface Point {
  x: number;
  y: number;
}

interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface RoutedEdge {
  edgeId: string;
  kind?: "input" | "output";
  points: Point[];
}
```

MessageとProgramは描画モデル上では同じTableとして扱う。

FieldとOperationはRowとして扱う。

すべての行の左右両側にPortを生成し、Port間の接続をEdgeとして表現する。

変換処理の入力と出力は、それぞれ独立したEdgeとして生成する。入力は「フィールド → 処理」（kind: input）、出力は「処理 → フィールド」（kind: output）とする。

Edgeのsourceとtargetは既定の向き（起点の右側から終点の左側へ）のPortを指す。実際にどちら側のPortを使うかは、表の位置関係に応じてルーターが決定する（9.1）。

描画モデルはドメインの概念を参照しない。レイアウトエンジン、ルーター、レンダラーはこのモデルのみを扱う。

## 7. 表の描画

### 7.1 メッセージ表

以下のようなカラムを持つ。

- グループ列（0個以上）
- フィールドID
- フィールド名
- データ型
- 長さ
- 必須・任意
- 説明

グループ列はフィールドの所属関係に応じて縦方向にセル結合する。

複数のグループ列による階層的または独立した分類を表現できるようにする。

フィールドの表示順序は定義順とする。

### 7.2 プログラム表

以下のようなカラムを持つ。

- グループ列（0個以上）
- 処理ID
- 処理名
- 変換内容
- 条件または変換式

プログラムが担当するすべてのOperationを一つの表に表示する。

OperationGroupに基づいてグループ列のセルを縦方向に結合する。

### 7.3 共通仕様

- 表のタイトルを表示する。
- メッセージ表とプログラム表を視覚的に区別する。
- カラム幅を設定可能にする（`layout.column_widths`。組み込みカラムのIDまたはグループ列のIDで指定する）。
- セル内の長いテキストは折り返して表示する。行の高さは折り返し後の行数に合わせる（8.1）。
- 各行の位置と高さをレイアウトエンジンが取得できるようにする。
- 表の左右の端に行単位の接続点を設ける。
- 結合セルによって接続点の位置が変化しないようにする。

## 8. 二次元レイアウト

表は二次元グリッド上に配置する。

各表の配置はDiagramのplacementsにおけるrowとcolumnによって指定する。

基本的なレイアウトは次のようになる。

```text
┌──────────┐  ┌──────────┐  ┌──────────┐
│Message A │─→│Program A │─→│Message B │
└──────────┘  └──────────┘  └────┬─────┘
      │                          │
      │       ┌──────────┐       │
      └──────→│Program B │       │
              └────┬─────┘       │
                   ↓             ↓
              ┌──────────┐  ┌──────────┐
              │Message C │  │Program C │
              └──────────┘  └────┬─────┘
                                 ↓
                            ┌──────────┐
                            │Message D │
                            └──────────┘
```

実際の描画では、表単位ではなく表の各行を接続する。

レイアウトエンジン（`src/layout/`）は以下を計算する。

- 各表の幅と高さ
- 各グリッド列の幅
- 各グリッド行の高さ
- 各表の絶対座標
- 各行の絶対座標
- 各Portの絶対座標
- 接続線のルーティングに使える表の間の空間（チャネル）
- 図全体の幅と高さ

表の配置はユーザーが指定する。完全自動レイアウトや、表・行の並べ替えは行わない。

### 8.1 表の寸法

行の高さはHTML生成時に確定させ、ブラウザでの計測は行わない。

- セルのテキスト幅を文字単位で見積もる。
  - ASCII印字可能文字は、ブラウザで実測した文字幅表を使用する（通常と太字。`scripts/measure-char-widths.ts` で再生成する）。
  - 等幅フォントのASCIIは0.62em、それ以外の文字（CJK、全角記号など）は全角幅（1em）とする。
  - 見積もりは過大側に寄せる。過大に見積もっても余白が増えるだけである。
- 折り返しをシミュレートして行数を求める。
  - 空白とCJK文字の前後を改行位置とし、長すぎる単語は任意の位置で改行する（`overflow-wrap: anywhere` 相当）。
  - 行頭禁則文字（閉じ括弧、句読点、小書き文字など）と行末禁則文字（開き括弧など）を扱う。
- 行の高さは `行数 × lineHeight + 2 × cellPaddingY + border` とする。行数は `maxLines`（既定8）を上限とし、超えたテキストは切り詰める。
- 結合セルが対象行の合計の高さに収まらない場合は、結合範囲の最終行を高くする。
- 表の幅は各カラム幅の合計に左右のborderを加えたものとする。
- 表の高さはタイトル、ヘッダー、全行の高さの合計とする。

### 8.2 グリッド配置

- 同一グリッド列の幅は、その列に配置される表の最大幅とする。
- 同一グリッド行の高さは、その行に配置される表の最大高さとする。
- 表はセルの左上に揃えて配置する。
- グリッド列・行の間隔は `column_gap`・`row_gap` を最小値とし、チャネルごとに追加の幅を加えられるようにする（9.8）。
- 図の周囲に余白（既定48px）を設ける。
- グリッド列の左側の空間を縦チャネル、グリッド行の上側の空間を横チャネルとする。最後のチャネルは右端・下端の余白である。

### 8.3 Portの座標

Portは行の内容領域（下側のborderを除く）の垂直方向の中央に置く。x座標は表の左端または右端とする。

## 9. 接続線のルーティング

接続線はSVGによって描画する。

水平線と垂直線を組み合わせた直交ルーティング（Orthogonal Edge Routing）を使用する。

以下の制約を設ける。

- 接続線は表の内部を貫通してはならない。
- 接続線は指定されたPortから開始・終了する。
- 接続線の終端に方向を示す矢印を描画する。
- 接続線同士の交差を可能な限り少なくする。
- 接続線の折れ曲がりを可能な限り少なくする。
- 無関係な接続線の重複を避ける。
- 接続線間に一定の間隔を設ける。
- 同一フィールドを起点とする分岐では、経路の共有を許可する。
- 分岐点と単なる交差点を視覚的に区別する。
- 左右方向だけでなく、上下方向に配置された表への接続にも対応する。
- 必要に応じて表の間隔を拡張する。
- 同じ入力に対して同じ描画結果を生成する。

ルーターは外部ライブラリを使わず独自に実装する（`src/routing/orthogonal.ts`）。表の矩形とPortの座標を入力とし、表の位置とPortの位置は変更しない。

以下では、起点Portまたは終点Portを共有する2本の接続線（分岐・合流）を「関連する」線と呼ぶ。関連する線は1本の木として描画されるため、経路の共有を許可する。それ以外の組み合わせを「無関係な」線と呼ぶ。

### 9.1 Portの選択

表の位置関係から、各接続線が使うPortの側を決める。

| 位置関係 | 起点側 | 終点側 |
|---|---|---|
| 終点の表が起点の表より右にある | 右 | 左 |
| 終点の表が起点の表より左にある（逆方向） | 左 | 右 |
| 横方向に重なる（同じグリッド列に縦に並ぶ） | 右 | 右（右側を迂回する） |

### 9.2 入力と出力が同じ側に接続する行

ある行の同じ側に、出ていく線と入ってくる線の両方が接続する場合、そのままでは両者が同じ引き出し線を通って重なる。

この場合はその側のPortを2つに分ける。行の中央から上下に `sharedPortOffset`（既定5px）ずらした位置に、出力用と入力用のPortを置く。

相手側の端点の平均y座標が小さい（上にある）方を上のPortに割り当て、行の近くで2つの束が交差しないようにする。

### 9.3 ルーティンググリッド

経路探索には疎な直交グリッドを使う。グリッド線のx座標・y座標は以下とする。

- 図の外周
- 各表の上下左右の辺と、そこから `clearance`（既定12px）離れた位置
- 各Portの座標（Portの行のy座標、表の端のx座標）
- 各チャネル内のレーン

レーンは、チャネルの両端から `clearance` 離れた範囲に `laneSpacing`（既定10px）以上の間隔で等間隔に置く。外側のレーンは表のclearance線と一致させ、候補座標同士がlaneSpacingより近くならないようにする。チャネルがclearanceの2倍より狭い場合は中央に1本だけ置く。

表の辺はすべてグリッド線であるため、表の矩形（境界を含む）に含まれる単位線分を通行不可とする。

Portから表の外側へclearanceだけ伸びる線分を引き出し線（stub）とし、Portの位置で接続線が表の端に沿って走らないようにする。

### 9.4 経路探索

各接続線について、(ノード, 進入方向) を状態とするA*探索を行う。

- 起点Portからは表の外向きに出発し、終点Portには表の内向きに到着する。
- 他のPortのノードは通過できない。
- ヒューリスティックは、終点までのマンハッタン距離と、残りの最小折れ曲がり数 × bendPenaltyの和とする。到着は必ず水平方向であるため、水平に進んでいて終点の行にいない場合は2回、垂直に進んでいる場合は1回の折れ曲がりが少なくとも残る。

経路のコストは以下の合計とする。

| 要素 | コスト | 既定値 |
|---|---|---|
| 線分の長さ | 長さ（px） | — |
| 関連する線が使用中の線分 | 長さ × `shareFactor` | 0.25 |
| 無関係な線が使用中の線分 | 長さ + `overlapPenalty` | 5000 |
| 折れ曲がり | `bendPenalty` | 24 |
| 無関係な線があるノードでの折れ曲がり | `touchPenalty` を追加 | 1500 |
| 無関係な線と直角に交差する | `crossingPenalty`（関連する線の束との交差はノードごとに1回） | 80 |
| 無関係な線があるノードへの、交差以外の進入 | `touchPenalty` | 1500 |
| 他のPortの引き出し線の先端を通る | `touchPenalty` | 1500 |
| 無関係な線と `minSeparation` 未満の距離で平行に走る | `proximityPenalty` | 400 |
| 無関係な線から `minSeparation` 未満の位置で折れ曲がる | `proximityPenalty` | 400 |

`minSeparation`（既定8px）は、同じ座標ではないが近すぎて接触しているように見える距離である。グリッドにはPortの行やclearance線など数px間隔の座標が含まれるため、この判定がないと無関係な線が数px間隔で並ぶことがある。近接の判定は、平行する線分については同じ範囲の隣接グリッド線上の線分、折れ曲がりについては同じグリッド行・列上の近傍ノードを対象とする。

### 9.5 ルーティング順序

接続線を起点Portごとにまとめ、まとまりの中で最も長い線のマンハッタン距離が短いものから順に経路を決める。分岐する線はまとめて配線される。短い束がPortの近くのレーンを先に使い、長い線はそれを迂回するため、長い線が短い線を横切りにくくなる。

同じ長さの場合は定義順とする。

### 9.6 引き直し（Rip-up and Reroute）

すべての線を配線した後、以下のいずれかに該当する線を取り除いて再探索する。他の線がすべて配置された状態で探索するため、多くの場合は空いているレーンが見つかる。最大 `rerouteRounds`（既定4）回繰り返す。

- 無関係な線と線分を共有している
- 無関係な線と、きれいな直角交差以外の形で接している
- 無関係な線と `minSeparation` 未満の距離で平行に走る、またはその近くで折れ曲がる

### 9.7 交差の削減

逐次的な配線では、各線はそれより前に配線された線しか考慮しないため、避けられる交差が残る。これを大域的な局所探索で削減する。

1. Portを共有する線をUnion-Findでまとめ、ネット（1本の木として描画される線の集合）とする。
2. 交差に関わる各ネットについて、そのネットの線を取り除き、他の線をすべて配置したまま再探索する。
3. 交差している2つのネットの組について、両方を取り除いて両方の順序で再探索する。これにより2本の線がレーンを入れ替えられる。
4. 移動は大域スコアが改善する場合にのみ採用し、改善しなければ元の経路に戻す。

大域スコアは以下の辞書式順序で比較する。結果が悪化することはなく、処理は必ず終了する。

1. 無関係な線の重複・接触の数
2. 無関係な線が `minSeparation` 未満に近づく箇所の数
3. 交差点の数（同じ点での交差は1つと数える）
4. 線の総延長と折れ曲がりのコスト

その他の規則：

- 再探索は、移動する線の現在の経路と端点を囲む範囲に、`clearance + 4 × laneSpacing` の余白を加えたウィンドウ内に限定する。
- 失敗した移動は、関係するネットのいずれかがその後移動するまで再試行しない。
- 最大 `crossingRounds`（既定3）回繰り返し、改善がなくなるか交差がなくなった時点で終了する。
- この処理は計算量が大きいため、最終的なレイアウトに対して1回だけ実行する（9.8）。

サンプルでの交差数（逐次配線のみ → 交差削減後）は、book order 81 → 46、book inventory 146 → 71、large message 837 → 262 である。交差削減は局所探索であり、最小の交差数を保証しない。

### 9.8 表の間隔の拡張

ルーティングの前後で、必要に応じてチャネルを広げる（`src/pipeline.ts`）。

1. **事前見積もり**：各縦チャネルについて、左のグリッド列から右の表の左側に入る線を集める。Portを共有する線を束としてまとめ、束の縦方向の範囲が同時に重なる最大数（区間グラフの彩色数）を必要レーン数とする。`(必要レーン数 + 1) × laneSpacing + 2 × clearance` に満たない分だけ、チャネルを最初から広げる。
2. **配線後の拡張**：交差削減なしで配線し、無関係な線の重複があるチャネル、またはすべてのレーンを使い切ったチャネルを `laneSpacing × min(8, max(2, ⌈重複数 / 8⌉))` だけ広げて、レイアウトと配線をやり直す。これを最大3回繰り返す。
3. **最終配線**：確定したレイアウトに対して、交差削減を含めて配線する。

### 9.9 分岐点と描画

- 関連する2本の線が、あるノードで少なくとも1つの方向を共有し、かつすべての方向は共有しない場合、そのノードを分岐点・合流点とし、点（円）を描画する。単なる交差点には点を描画しない。
- 障害物を避ける経路が見つからなかった線は、引き出し線と中央の垂直線からなる簡易的な経路で描画し、`fallback` クラスを付けて区別する。
- 線の色はkindで区別する（入力：青、出力：緑）。終端には同じ色の矢印を描画する。

### 9.10 決定性

すべての反復順序（グリッド座標、接続線、ネット、候補の移動）を固定する。A*のヒープでは、同じ評価値の状態をg値の大きい順、次に挿入順で取り出す。これにより、同じ入力に対して常に同じ経路を生成する。

## 10. HTML生成

HTMLは以下の構造を基本とする。

```html
<div class="diagram">
  <div class="tables">
    <!-- Message tables -->
    <!-- Program tables -->
  </div>

  <svg class="connections">
    <!-- Routed edges -->
  </svg>
</div>
```

表とSVGは共通の座標系を使用する。

表は計算済みの座標に絶対配置し、SVGのviewBoxと表示領域を図全体のサイズに合わせる。

HTMLの表とSVGの接続線の位置がずれないように、レンダリング時のカラム幅、行高、フォント、セルのpadding、borderなどを制御する。

- 寸法に影響するCSSの値は、レイアウトエンジンと同じメトリクス（`TableMetrics`）から生成する。
- すべてのセルの内容領域に、8.1で算出した高さをピクセル単位で明示的に指定する。各行にはrowspanを持たないセルが少なくとも1つあるため、ブラウザのテーブルレイアウトが行の位置を変えることはない。
- フォントの違いによって折り返しが見積もりと異なった場合でも、テキストが切り詰められるだけで、表と接続線の位置はずれない。
- 実際のブラウザで表・行・接続線の位置とテキストの切り詰めの有無を検証するテストを用意する（`npm run test:browser`）。

生成するHTMLは次の条件を満たすこと。

- JavaScriptを実行しなくても閲覧できる。
- 外部CDNへのアクセスを必要としない。
- 可能な限り単一HTMLファイルで完結する。
- 大きな図はスクロールによって閲覧できる。
- テキストを選択・コピーできる。
- ブラウザのページ内検索を利用できる。
- 入力データに含まれる文字列を適切にHTMLエスケープする。

ズーム、ドラッグ、折りたたみ、ホバーによる情報表示などのインタラクティブ機能は必要としない。

例外として、接続線をクリックすると、その線と分岐点・合流点でつながった線すべて（ネット、9.7）を強調表示する。JavaScriptは使わず、CSSの `:focus` で実現する。

- ルーターは各接続線と分岐点にネットのIDを付けて返す。
- ネットごとに、その線、当たり判定用の線、分岐点を `tabindex="-1"` のSVGグループにまとめ、クリックでフォーカスを受け取れるようにする。当たり判定用の線は、見える線と同じ経路で幅8pxの透明な線とする。
- フォーカスされたネットの線は太く描画し、それ以外のネットは薄く表示する。
- 線以外の領域（表や背景）をクリックするとフォーカスが外れ、強調が解除される。別のネットの線をクリックすると、強調がそのネットに移る。
- 分岐点はネットごとに、そのネットの線の上に描画する。

## 11. ドキュメント生成

同じ仕様から、相互にリンクされた静的HTMLのドキュメント一式を生成する（`src/documents/`）。

| ファイル | 内容 |
|---|---|
| `index.html` | 各ドキュメントとDiagramへのリンクを含む概要 |
| `field-definitions.html` | フィールド定義書。MessageTypeごとのフィールド（グループは結合セル、追加属性は追加カラム）、グループの範囲、各Messageを読み書きするプログラム |
| `field-mappings.html` | フィールドマッピング一覧表。各フィールドの設定元の処理、入力フィールド、入出力の多重度、条件、変換式、起源フィールド、参照する処理 |
| `program-specs.html` | プログラム変換仕様書。各プログラムの入出力メッセージと、処理ごとの多重度、入出力フィールド、条件、変換式、説明 |
| `<diagram>.html` | 各Diagram |

フィールド単位の依存関係（書き込む処理、読み込む処理、起源）は `src/analysis/lineage.ts` で導出する。起源フィールドは、変換を上流にたどり、どの処理からも書き込まれないフィールドに到達するまで探索して求める。入力のない処理（定数など）だけから計算される値には起源フィールドがない。

仕様は複数のYAMLファイルに分割できる。ディレクトリを指定した場合は再帰的に `*.yaml` / `*.yml` を探し、すべてを1つの仕様に統合する。

## 12. バリデーション

HTML生成前に以下の検証を行う。

- IDの一意性
- MessageTypeの参照整合性
- Messageの参照整合性
- Fieldの参照整合性
- ProgramおよびOperationの参照整合性
- グループに所属する要素の存在
- グループ内の行の連続性
- 同じ分類軸内でのグループの重複
- 表の配置の重複
- 表示対象に必要な接続先の存在
- 入力と出力の両方が空のOperationの検出

同一フィールドを複数のOperationが出力先として参照している場合には警告する。

データフローの循環も検出して警告する。ただし、循環する依存関係自体を一律に禁止する必要はない。

エラーがある場合は、対象のIDと具体的な原因を出力する。

## 13. アーキテクチャ

処理を以下の段階に分離する。

```text
YAML Specification
        |
        v
Parser
        |
        v
Domain Model
        |
        v
Validator / Reference Resolver
        |
        v
Model Compiler
        |
        v
Table / Port / Edge Model
        |
        v
Grid Layout Engine  <-----+
        |                 | チャネルの拡張（9.8）
        v                 |
Orthogonal Edge Router ---+
        |
        v
Static HTML Renderer
        |
        v
HTML + CSS + SVG
```

各モジュールの責務を明確に分離する。

Parserは描画情報を扱わない。

Model Compilerはドメインモデルを描画モデルに変換する。ドメインモデルと描画モデルの両方を知るのはModel Compilerだけである。

Layout Engineは表とポートの座標を計算する。

Edge Routerは表の矩形とポートの座標を入力として経路を計算する。

`pipeline.ts` は各段階を接続し、レイアウトと配線の繰り返し（9.8）を制御する。

HTML Rendererは確定済みのレイアウトおよび経路をHTMLとSVGに変換する。

HTML Rendererにドメイン固有の変換ロジックを持たせない。

ドキュメント生成（`documents/`）は、ドメインモデルと `analysis/lineage.ts` の依存関係を入力とする。

## 14. ディレクトリ構成

```text
project/
├── package.json
├── tsconfig.json
├── bin/
│   └── fieldflow.js
├── src/
│   ├── cli.ts
│   ├── index.ts           # ライブラリAPI
│   ├── pipeline.ts
│   ├── domain/
│   │   └── model.ts
│   ├── parser/
│   │   └── yaml.ts
│   ├── validation/
│   │   ├── validator.ts
│   │   └── resolver.ts
│   ├── compiler/
│   │   └── compiler.ts
│   ├── diagram/
│   │   └── model.ts
│   ├── layout/
│   │   ├── grid.ts
│   │   ├── geometry.ts
│   │   └── char-widths.ts # 生成ファイル
│   ├── routing/
│   │   └── orthogonal.ts
│   ├── renderer/
│   │   ├── html.ts
│   │   ├── table.ts
│   │   ├── svg.ts
│   │   ├── style.ts
│   │   └── escape.ts
│   ├── analysis/
│   │   └── lineage.ts
│   └── documents/
│       ├── site.ts
│       ├── page.ts
│       ├── field-definitions.ts
│       ├── field-mappings.ts
│       └── program-specs.ts
├── scripts/               # サンプル生成、文字幅の計測
├── tests/
│   └── browser/           # 実ブラウザでのレイアウト検証
├── examples/
└── dist/
```

ディレクトリ構成は責務の分離を示すものであり、必要以上に細かくファイルを分割する必要はない。

## 15. CLI

以下のインターフェースを提供する。

```sh
fieldflow validate <spec.yaml|dir>...

fieldflow render <spec.yaml|dir>... \
  [--diagram authorization_flow] \
  [--output dist/authorization.html]

fieldflow docs <spec.yaml|dir>... [--output dist/] [--no-diagrams]
```

- `render` は `--diagram` を指定すると1つのファイルを出力する。指定しない場合は、すべてのDiagramを `--output` のディレクトリに出力する。
- `docs` はドキュメント一式（11）を `--output` のディレクトリに出力する。
- 終了コードは、0：正常（警告を含む）、1：仕様のエラー、2：使用方法の誤りとする。

## 16. テスト要件

少なくとも以下をテストする。

- YAMLのパース
- 参照整合性の検証
- FieldGroupからrowspanへの変換
- OperationGroupからrowspanへの変換
- 複数グループ列の生成
- 1対1、1対N、N対1、N対Mの変換
- 入力または出力が存在しない変換
- 同一メッセージを複数プログラムが参照するケース
- 多段階のメッセージ変換
- 同一MessageTypeの再利用
- 二次元グリッドの座標計算
- ポートの座標計算
- 接続線の障害物回避
- 接続線の分岐
- 縦に並ぶ表、逆方向の表への接続
- 同じ側に入力と出力が接続する行でのPortの分割
- 無関係な接続線の重複・近接の回避
- 交差の削減と交差数の報告
- HTMLエスケープ
- 描画結果の決定性
- 実際のブラウザでの表・行・接続線の位置とテキストの切り詰め

多数のフィールドを含むメッセージを扱うことを想定し、100フィールド以上の表を含むサンプルでも検証する。

## 17. 設計上の原則

本ツールは汎用的なグラフエディタではなく、メッセージとデータ変換仕様に特化したドキュメントジェネレーターである。

以下の原則を維持すること。

- 構造化された仕様データを唯一の正本とする。
- 図は仕様データから生成する派生物とする。
- データの意味と表示方法を分離する。
- メッセージフォーマットとデータフロー上のメッセージを分離する。
- フィールドはフラットに定義する。
- 論理的なグループ化を物理的なデータ構造と混同しない。
- データ依存関係とプログラムの実行順序を混同しない。
- グラフ構造と表の配置を分離する。
- 表の描画と接続線のルーティングを分離する。
- 不必要なフレームワークや抽象化を導入しない。
