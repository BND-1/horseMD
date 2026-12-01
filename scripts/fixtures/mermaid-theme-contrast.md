# Mermaid 各类图表（主题对比度）

时序图（用户 2026-12-01 的例子）：

```mermaid
sequenceDiagram
participant User
participant Browser
participant Server
User->>Browser: 输入用户名和密码
Browser->>Server: 发送登录请求 (包含用户名和密码)
Server-->>Browser: 验证请求
alt 用户名或密码错误
    Server-->>Browser: 返回错误信息
    Browser-->>User: 显示错误信息
else 验证成功
    Server->>Server: 验证用户身份
    Server->>Browser: 返回会话信息 (例如 Session ID, Cookie)
    Browser-->>User: 保存会话信息
end
```

时序图：编号、注释、激活、循环、背景块：

```mermaid
sequenceDiagram
autonumber
actor 用户
participant A as 前端
participant B as 后端
Note over 用户,A: 打开页面
用户->>+A: 点击登录
loop 每 5 秒
    A->>B: 心跳
end
rect rgb(200, 220, 255)
    B-->>A: 数据
end
A-->>-用户: 显示结果
Note right of B: 记录日志
```

流程图：子图、边上文字、AI 常写的写死颜色：

```mermaid
flowchart TD
    A[开始] --> B{是否登录?}
    B -->|是| C[进入首页]
    B -->|否| D[跳转登录页]
    D --> E((结束))
    subgraph 后台
        C --> F[(数据库)]
        F --> G>记录日志]
    end
    style A fill:#f9f,stroke:#333,stroke-width:2px
    style D fill:#bbf,stroke:#f66,stroke-width:2px,stroke-dasharray: 5 5
    classDef green fill:#9f6,stroke:#333,stroke-width:2px;
    classDef dark fill:#222,stroke:#000,color:#111;
    class C green
    class G dark
    linkStyle 0 stroke:#333,stroke-width:2px
```

类图：

```mermaid
classDiagram
    class Animal {
        +String name
        +eat() void
    }
    class Dog {
        +bark() void
    }
    Animal <|-- Dog
    Animal "1" --> "*" Food : 吃
    note for Dog "会叫"
```

状态图：

```mermaid
stateDiagram-v2
    [*] --> 草稿
    草稿 --> 审核中 : 提交
    审核中 --> 已发布 : 通过
    审核中 --> 草稿 : 退回
    state 已发布 {
        [*] --> 公开
        公开 --> 隐藏
    }
    已发布 --> [*]
    note right of 草稿 : 可以编辑
```

ER 图：

```mermaid
erDiagram
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ LINE_ITEM : contains
    CUSTOMER {
        string name
        string email
    }
```

甘特图：

```mermaid
gantt
    title 发布计划
    dateFormat YYYY-MM-DD
    section 开发
    设计 :done, a1, 2026-01-01, 5d
    编码 :active, a2, after a1, 7d
    section 测试
    回归 :crit, b1, after a2, 3d
    发布 :milestone, m1, after b1, 0d
```

饼图：

```mermaid
pie title 时间分配
    "写作" : 45
    "阅读" : 25
    "开会" : 15
    "其他" : 10
    "休息" : 5
```

用户旅程：

```mermaid
journey
    title 写一篇文章
    section 构思
      找选题: 5: 我
      列大纲: 3: 我
    section 写作
      初稿: 2: 我, 编辑
      修改: 4: 编辑
```

Git 图：

```mermaid
gitGraph
    commit
    branch feature
    checkout feature
    commit
    commit
    checkout main
    merge feature
    commit
```

思维导图：

```mermaid
mindmap
  root((HorseMD))
    编辑
      所见即所得
      源码模式
    导出
      PDF
      HTML
    同步
```

时间线：

```mermaid
timeline
    title 版本历史
    2025 : 第一版
    2026 : 多窗口 : 云同步
         : 手机版
```

象限图：

```mermaid
quadrantChart
    title 优先级
    x-axis 低投入 --> 高投入
    y-axis 低价值 --> 高价值
    quadrant-1 马上做
    quadrant-2 计划做
    quadrant-3 委托
    quadrant-4 不做
    功能A: [0.3, 0.6]
    功能B: [0.45, 0.23]
    功能C: [0.7, 0.8]
```

XY 图：

```mermaid
xychart-beta
    title "月度字数"
    x-axis ["一月", "二月", "三月", "四月"]
    y-axis "字数" 0 --> 10000
    bar [5000, 6000, 7500, 8200]
    line [5000, 6000, 7500, 8200]
```

需求图：

```mermaid
requirementDiagram
    requirement login {
        id: 1
        text: "用户可以登录"
        risk: high
        verifymethod: test
    }
    element test_case {
        type: simulation
    }
    test_case - verifies -> login
```

桑基图：

```mermaid
sankey-beta

Writing,Published,30
Writing,Drafts,10
Published,Read,25
```

块图：

```mermaid
block-beta
    columns 3
    a["输入"] b["处理"] c["输出"]
    a --> b
    b --> c
```

数据包图：

```mermaid
packet-beta
    0-15: "源端口"
    16-31: "目的端口"
    32-63: "序号"
```

架构图：

```mermaid
architecture-beta
    group api(cloud)[API]
    service db(database)[Database] in api
    service server(server)[Server] in api
    db:L -- R:server
```

看板：

```mermaid
kanban
  todo[待办]
    t1[写文档]
  doing[进行中]
    t2[修 bug]
  done[完成]
    t3[发布]
```

C4 图：

```mermaid
C4Context
    title 系统上下文
    Person(user, "用户")
    System(app, "HorseMD")
    Rel(user, app, "写作")
```

自己指定主题的图（保留它的主题）：

```mermaid
%%{init: {"theme": "forest"}}%%
flowchart LR
    X[森林主题] --> Y[保留]
```
