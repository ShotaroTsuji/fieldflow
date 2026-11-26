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

ドメインモデルを以下の汎用的な描画モデルに変換する。

```typescript
interface Diagram {
  id: string;
  tables: Table[];
  edges: Edge[];
  placements: Placement[];
}

interface Table {
  id: string;
  title: string;
  kind: "message" | "program";
  columns: Column[];
  rows: Row[];
  ports: Port[];
}

interface Column {
  id: string;
  title: string;
  width: number;
}

interface Row {
  id: string;
  cells: Cell[];
}

interface Cell {
  columnId: string;
  text: string;
  rowSpan?: number;
  colSpan?: number;
}

interface Port {
  id: string;
  rowId: string;
  side: "left" | "right";
}

interface Edge {
  id: string;
  source: string;
  target: string;
  label?: string;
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
  points: Point[];
}
```

MessageとProgramは描画モデル上では同じTableとして扱う。

FieldとOperationはRowとして扱う。

フィールドおよび変換処理の行にPortを生成し、Port間の接続をEdgeとして表現する。

変換処理の入力と出力は、それぞれ独立したEdgeとして生成する。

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
- カラム幅を設定可能にする。
- セル内の長いテキストに対応する。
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

レイアウトエンジンは以下を計算する。

- 各表の幅と高さ
- 各グリッド列の幅
- 各グリッド行の高さ
- 各表の絶対座標
- 各行の絶対座標
- 各Portの絶対座標
- 図全体の幅と高さ

同一グリッド列の幅は、その列に配置される表の最大幅を基準とする。

同一グリッド行の高さは、その行に配置される表の最大高さを基準とする。

表の配置は原則としてユーザーが指定する。完全自動レイアウトは初期実装の対象外とする。

## 9. 接続線のルーティング

接続線はSVGによって描画する。

原則として、水平線と垂直線を組み合わせた直交ルーティング（Orthogonal Edge Routing）を使用する。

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

表の矩形を障害物として扱い、接続線が障害物を回避する経路を計算する。

初期実装では、表の間の空間にルーティング用のレーンを設定する方式、または障害物を考慮した直交経路探索方式を検討する。

既存のルーティングライブラリを利用してもよいが、固定された表の位置およびポートの位置を維持できることを条件とする。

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

表は計算済みの座標に配置し、SVGのviewBoxと表示領域を図全体のサイズに合わせる。

HTMLの表とSVGの接続線の位置がずれないように、レンダリング時のカラム幅、行高、フォント、セルのpadding、borderなどを制御する。

初期実装では固定の行高とカラム幅を採用してもよい。可変行高を採用する場合は、ビルド時に実際の描画寸法を計測するなどして座標を確定させる。

生成するHTMLは次の条件を満たすこと。

- JavaScriptを実行しなくても閲覧できる。
- 外部CDNへのアクセスを必要としない。
- 可能な限り単一HTMLファイルで完結する。
- 大きな図はスクロールによって閲覧できる。
- テキストを選択・コピーできる。
- ブラウザのページ内検索を利用できる。
- 入力データに含まれる文字列を適切にHTMLエスケープする。

ズーム、ドラッグ、折りたたみ、ホバーによる情報表示などのインタラクティブ機能は必要としない。

## 11. バリデーション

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

## 12. アーキテクチャ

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
Grid Layout Engine
        |
        v
Orthogonal Edge Router
        |
        v
Static HTML Renderer
        |
        v
HTML + CSS + SVG
```

各モジュールの責務を明確に分離する。

Parserは描画情報を扱わない。

Model Compilerはドメインモデルを描画モデルに変換する。

Layout Engineは表とポートの座標を計算する。

Edge Routerは表の矩形とポートの座標を入力として経路を計算する。

HTML Rendererは確定済みのレイアウトおよび経路をHTMLとSVGに変換する。

HTML Rendererにドメイン固有の変換ロジックを持たせない。

## 13. ディレクトリ構成

```text
project/
├── package.json
├── tsconfig.json
├── definitions/
│   ├── message-types/
│   ├── messages/
│   ├── programs/
│   └── diagrams/
├── src/
│   ├── cli.ts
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
│   │   └── geometry.ts
│   ├── routing/
│   │   └── orthogonal.ts
│   └── renderer/
│       ├── html.ts
│       ├── table.ts
│       ├── svg.ts
│       └── style.ts
├── tests/
├── examples/
└── dist/
```

ディレクトリ構成は責務の分離を示すものであり、必要以上に細かくファイルを分割する必要はない。

## 14. CLI

以下のようなインターフェースを提供する。

```sh
fieldflow validate specification.yaml

fieldflow render specification.yaml \
  --diagram authorization_flow \
  --output dist/authorization.html
```

将来的には複数のYAMLファイルに分割した仕様定義も読み込めるようにする。

## 15. テスト要件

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
- HTMLエスケープ
- 描画結果の決定性

多数のフィールドを含むメッセージを扱うことを想定し、100フィールド以上の表を含むサンプルでも検証する。

## 16. 初期実装の優先順位

### Phase 1：データモデルと表の生成

- YAMLの読み込み
- ドメインモデル
- バリデーション
- 描画モデル
- HTMLテーブルの生成
- グループ列のセル結合

### Phase 2：レイアウトと基本的な接続線

- 二次元グリッド配置
- ポートの座標計算
- SVGによる直交接続線
- 分岐・合流・多段変換

### Phase 3：ルーティングの改善

- 障害物回避
- レーン割り当て
- 接続線の重複防止
- 交差の削減
- 分岐経路の共有
- 大規模な図への対応

### Phase 4：ドキュメント生成機能の拡充

- 複数の仕様ファイルへの対応
- 同一仕様からの複数Diagramの生成
- フィールド定義書の生成
- フィールドマッピング一覧表の生成
- プログラム変換仕様書の生成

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

まずPhase 1およびPhase 2の実装を行い、動作確認用のYAMLと、実際にブラウザで閲覧できる静的HTMLのサンプルを作成すること。
